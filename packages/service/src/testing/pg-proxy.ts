/**
 * A TCP proxy in front of a Postgres server, for tests that break connections on purpose. Rules
 * match what a client sends (statements arrive as text inside protocol messages) and delay it, or
 * cut the connection: both sides (a lost connection), or only the client's (a NAT or load balancer
 * dropping it: the server's backend lives on, idle, until its own timeout ends it).
 */
import { once } from "node:events";
import type { AddressInfo, Socket } from "node:net";
import { connect, createServer } from "node:net";

export interface PgProxyConnection {
  client: Socket;
  /** What the client sent since its last COMMIT or ROLLBACK (latin1 text). */
  transaction: string;
  upstream: Socket;
}

export type PgProxyAction =
  /** Holds what the client sent for `ms` before passing it on (later messages queue behind it). */
  | { kind: "delay"; ms: number }
  /** Closes both sides: the server sees the client go, the client sees the server go. */
  | { kind: "kill" }
  /** Closes the client's side only: the server's backend keeps its session and transaction. */
  | { kind: "killClient" }
  /** Passes it on; for `onFire` to see the connection. */
  | { kind: "observe" };

export interface PgProxyRule {
  action: PgProxyAction;
  /** Also requires the connection's current transaction to match (see `transaction`). */
  inTransaction?: RegExp;
  /** Matches a chunk the client sends (latin1 text). */
  match: RegExp;
  /** Called with the connection each time the rule fires. */
  onFire?: (connection: PgProxyConnection) => void;
  /** Removes the rule once it fired. */
  once?: boolean;
}

export interface PgProxy {
  addRule: (rule: PgProxyRule) => void;
  clearRules: () => void;
  /** Closes every connection and stops listening. */
  close: () => Promise<void>;
  port: number;
  /** `url` with its host and port pointing at the proxy. */
  urlFor: (url: string) => string;
}

const ENDS_TRANSACTION = /\b(?:commit|rollback)\b/iu;

/** Starts a proxy on a free local port that forwards to `target` (a postgres:// URL's host). */
export const startPgProxy = async (target: { host: string; port: number }): Promise<PgProxy> => {
  const rules: PgProxyRule[] = [];
  const connections = new Set<PgProxyConnection>();

  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    const connection: PgProxyConnection = { client, transaction: "", upstream };
    connections.add(connection);
    client.on("data", (chunk) => {
      const text = chunk.toString("latin1");
      connection.transaction += text;
      const fired = rules.filter(
        (rule) =>
          rule.match.test(text) &&
          (!rule.inTransaction || rule.inTransaction.test(connection.transaction)),
      );
      let holdMs = 0;
      let cut: "both" | "client" | null = null;
      for (const rule of fired) {
        if (rule.once) {
          rules.splice(rules.indexOf(rule), 1);
        }
        rule.onFire?.(connection);
        if (rule.action.kind === "delay") {
          holdMs = Math.max(holdMs, rule.action.ms);
        } else if (rule.action.kind === "kill") {
          cut = "both";
        } else if (rule.action.kind === "killClient") {
          cut ??= "client";
        }
      }
      if (ENDS_TRANSACTION.test(text)) {
        connection.transaction = "";
      }
      if (cut) {
        client.destroy();
        if (cut === "both") {
          upstream.destroy();
        }
        return;
      }
      if (holdMs === 0) {
        upstream.write(chunk);
        return;
      }
      // Nothing more is read from the client meanwhile, so what it sends next stays behind this.
      client.pause();
      setTimeout(() => {
        if (!upstream.destroyed) {
          upstream.write(chunk);
        }
        client.resume();
      }, holdMs);
    });
    upstream.on("data", (chunk) => {
      if (!client.destroyed) {
        client.write(chunk);
      }
    });
    // The server ending the session ends the client's too; the client going away doesn't end
    // the server's (that is what `killClient` keeps): it leaves when its own timeout fires.
    upstream.on("close", () => {
      client.destroy();
      connections.delete(connection);
    });
    client.on("error", () => null);
    upstream.on("error", () => null);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // SAFETY: a TCP server listening on a host and port reports an AddressInfo.
  const { port } = server.address() as AddressInfo;

  return {
    addRule: (rule) => {
      rules.push(rule);
    },
    clearRules: () => {
      rules.length = 0;
    },
    close: async () => {
      for (const connection of connections) {
        connection.client.destroy();
        connection.upstream.destroy();
      }
      server.close();
      await once(server, "close");
    },
    port,
    urlFor: (url) => {
      const proxied = new URL(url);
      proxied.hostname = "127.0.0.1";
      proxied.port = String(port);
      return proxied.toString();
    },
  };
};

/** Host and port of a postgres:// URL, for `startPgProxy`. */
export const targetOf = (url: string) => {
  const parsed = new URL(url);
  return { host: parsed.hostname, port: Number(parsed.port || "5432") };
};
