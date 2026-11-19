import { z } from "zod";
import { once } from "node:events";
import type { Socket } from "node:net";
import { connect, createServer } from "node:net";

const listeningAddress = z.object({ port: z.number() });

export interface PgProxyConnection {
  client: Socket;
  state: "open" | "stalled" | "blackholed" | "losingReply";
  transaction: string;
  upstream: Socket;
}

type PgProxyAction =
  | { kind: "delay"; ms: number }
  | { kind: "kill" }
  | { kind: "killClient" }
  | { kind: "observe" }
  | { kind: "stall" }
  | { kind: "blackhole" }
  | { kind: "loseReply" };

interface PgProxyRule {
  action: PgProxyAction;
  inTransaction?: RegExp;
  match: RegExp;
  onFire?: (connection: PgProxyConnection) => void;
  once?: boolean;
}

export interface PgProxy {
  addRule: (rule: PgProxyRule) => void;
  clearRules: () => void;
  close: () => Promise<void>;
  port: number;
  /** So both ends finally learn they are gone. */
  releaseStuck: () => void;
  urlFor: (url: string) => string;
}

/** As a word: "read committed" and values like "committed" don't count. */
export const COMMIT = /\bcommit\b/iu;

const ENDS_TRANSACTION = /\b(?:commit|rollback)\b/iu;

const READY_FOR_QUERY = Buffer.from([0x5a, 0, 0, 0, 5]);

export const startPgProxy = async (target: { host: string; port: number }) => {
  const rules: PgProxyRule[] = [];
  const connections = new Set<PgProxyConnection>();
  const blackholed = new Set<PgProxyConnection>();

  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    const connection: PgProxyConnection = { client, state: "open", transaction: "", upstream };
    connections.add(connection);
    let lostReply = Buffer.alloc(0);
    client.on("data", (chunk) => {
      if (connection.state === "blackholed") {
        return;
      }

      const text = chunk.toString("latin1");
      connection.transaction += text;

      const fired = rules.filter(
        (rule) =>
          rule.match.test(text) &&
          (!rule.inTransaction || rule.inTransaction.test(connection.transaction)),
      );

      let holdMs = 0;
      let cut: "both" | "client" | null = null;
      let stall = false;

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
        } else if (rule.action.kind === "stall") {
          stall = true;
        } else if (rule.action.kind === "blackhole") {
          connection.state = "blackholed";
          blackholed.add(connection);
        } else if (rule.action.kind === "loseReply") {
          connection.state = "losingReply";
        }
      }

      if (ENDS_TRANSACTION.test(text)) {
        connection.transaction = "";
      }

      if (connection.state === "blackholed") {
        return;
      }

      if (cut) {
        client.resetAndDestroy();

        if (cut === "both") {
          upstream.destroy();
        }

        return;
      }

      if (stall) {
        connection.state = "stalled";
        upstream.pause();
      }

      if (holdMs === 0) {
        upstream.write(chunk);

        return;
      }

      client.pause();
      setTimeout(() => {
        if (!upstream.destroyed) {
          upstream.write(chunk);
        }

        client.resume();
      }, holdMs);
    });
    upstream.on("data", (chunk) => {
      if (connection.state === "losingReply") {
        lostReply = Buffer.concat([lostReply, chunk]);

        if (lostReply.includes(READY_FOR_QUERY)) {
          client.resetAndDestroy();
        }

        return;
      }

      if (!client.destroyed && connection.state !== "blackholed") {
        client.write(chunk);
      }
    });
    upstream.on("close", () => {
      if (connection.state !== "blackholed") {
        client.destroy();
      }

      connections.delete(connection);
    });
    client.on("error", () => null);
    upstream.on("error", () => null);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = listeningAddress.parse(server.address());

  return {
    addRule: (rule) => {
      rules.push(rule);
    },
    clearRules: () => {
      rules.length = 0;
    },
    close: async () => {
      for (const connection of [...connections, ...blackholed]) {
        connection.client.destroy();
        connection.upstream.destroy();
      }

      server.close();
      await once(server, "close");
    },
    port,
    releaseStuck: () => {
      for (const connection of [...connections, ...blackholed]) {
        if (connection.state !== "open") {
          connection.client.destroy();
          connection.upstream.destroy();
        }
      }

      blackholed.clear();
    },
    urlFor: (url) => {
      const proxied = new URL(url);
      proxied.hostname = "127.0.0.1";
      proxied.port = String(port);

      return proxied.toString();
    },
  } satisfies PgProxy;
};

export const targetOf = (url: string) => {
  const parsed = new URL(url);

  return { host: parsed.hostname, port: Number(parsed.port || "5432") };
};
