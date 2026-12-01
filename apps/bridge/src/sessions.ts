import type { CloseReason, Frame } from "@repo/contract/bridge/bridge-frames";
import { closeFrame, dataFrames, frameOrder } from "@repo/contract/bridge/bridge-frames";
import type {
  BridgedLogin,
  BridgeMessage,
  BridgeStatement,
  CopyJob,
  ServerMessage,
  StatementResult,
} from "@repo/contract/bridge/bridge-protocol";
import {
  encodeMessage,
  messageReader,
  NEEDS_SECRETS,
  serverMessageSchema,
} from "@repo/contract/bridge/bridge-protocol";
import postgres from "postgres";

import type { Connection } from "./database.ts";
import { closeReasonOf, connectTo, EXTENDED, serverErrorOf } from "./database.ts";
import { resolveTarget } from "./host-check.ts";
import type { PasswordVault } from "./passwords.ts";

const IDLE_TUNNEL_MS = 10 * 60_000;
const IDLE_CONNECTION_MS = 60_000;
const CURSOR_BATCH = 100;

/** What a copy job is handed: it runs on its own and reports to the server as it goes. */
type CopyRunner = (job: CopyJob) => Promise<"accepted" | Error>;

export interface SessionsOptions {
  copy: CopyRunner;
  log: (line: string) => void;
  passwords: PasswordVault;
  /** Posts frames to the server, in order. */
  post: (frames: readonly Frame[]) => Promise<void>;
}

interface Pooled {
  hadPassword: boolean;
  key: string;
  login: BridgedLogin;
  sql: Connection;
}

interface Tunnel {
  closed: boolean;
  connection: Pooled | null;
  id: string;
  lastActive: number;
  next: number;
  openedAt: number;
  order: ReturnType<typeof frameOrder>;
  queue: Promise<unknown>;
  read: ReturnType<typeof messageReader>;
  running: { cancel: () => void } | null;
  statements: number;
}

const short = (tunnel: string) => tunnel.slice(0, 8);

const tracking: (tunnel: Tunnel) => Track = (tunnel) => (query) => {
  tunnel.running = query;

  return query;
};

const readOnlyRefusal = {
  code: "25006",
  message: "cannot execute a write in a read-only source: it is read-only on its bridge too",
};

const cut = (text: string, chars: number | undefined) =>
  chars !== undefined && text.length > chars
    ? { cut: true, text: text.slice(0, chars) }
    : { cut: false, text };

const cellsOf = (row: readonly (Buffer | null)[], chars: number | undefined) => {
  let wasCut = false;

  const cells = row.map((value) => {
    if (value === null) {
      return null;
    }

    const kept = cut(value.toString("utf-8"), chars);
    wasCut ||= kept.cut;

    return kept.text;
  });

  return { cells, wasCut };
};

const columnsOf = (columns: readonly { name: string; type: number }[]) =>
  columns.map((column) => ({ name: column.name, type: column.type }));

const countOf = (count: number | null) => (Number.isInteger(count) ? count : null);

const unrun = (parameters: number) =>
  ({
    columns: [],
    command: "",
    count: null,
    durationMs: 0,
    parameters,
    rows: [],
    truncated: false,
  }) satisfies StatementResult;

type Track = <T extends { cancel: () => void }>(query: T) => T;

const readToCap = async (
  sql: Connection,
  statement: BridgeStatement,
  cap: number,
  track: Track,
) => {
  const rows: (string | null)[][] = [];
  let truncated = false;

  const batches = track(sql.unsafe(statement.text, statement.params, EXTENDED).raw()).cursor(
    Math.min(cap, CURSOR_BATCH),
  );

  for await (const batch of batches) {
    for (const row of batch.slice(0, cap - rows.length)) {
      const { cells, wasCut } = cellsOf(row, statement.cellChars);
      truncated ||= wasCut;
      rows.push(cells);
    }

    if (rows.length >= cap) {
      break;
    }
  }

  return { rows, truncated: truncated || rows.length >= cap };
};

const execute = async (sql: Connection, statement: BridgeStatement, track: Track) => {
  const started = performance.now();

  const described =
    statement.describe === true || statement.stopAtCap === true
      ? await sql.unsafe(statement.text, statement.params, EXTENDED).describe()
      : null;

  const parameters = described?.types.length ?? statement.params.length;

  if (statement.describe === true && parameters !== statement.params.length) {
    return { result: unrun(parameters), stop: true };
  }

  if (statement.stopAtCap === true && statement.rowCap !== undefined && described !== null) {
    const read = await readToCap(sql, statement, statement.rowCap, track);

    return {
      result: {
        columns: columnsOf(described.columns),
        command: "",
        count: null,
        durationMs: Math.round(performance.now() - started),
        parameters,
        ...read,
      } satisfies StatementResult,
      stop: false,
    };
  }

  const answer = await track(sql.unsafe(statement.text, statement.params, EXTENDED).raw());

  const kept = statement.rowCap === undefined ? answer : answer.slice(0, statement.rowCap);
  const rows = kept.map((row) => cellsOf(row, statement.cellChars));

  return {
    result: {
      columns: columnsOf(described?.columns ?? answer.columns),
      command: answer.command,
      count: countOf(answer.count),
      durationMs: Math.round(performance.now() - started),
      parameters,
      rows: rows.map(({ cells }) => cells),
      truncated: kept.length < answer.length || rows.some(({ wasCut }) => wasCut),
    } satisfies StatementResult,
    stop: false,
  };
};

/**
 * Every tunnel the server opens through one pairing: each a transaction on a connection to the
 * host and port its `begin` names, resolved here and refused when any address it resolves to is
 * link-local, multicast, broadcast, unspecified or reserved. A connection goes back to a small
 * pool once its tunnel closes, rolled back and reset, and closes after a minute unused.
 */
export const createSessions = (options: SessionsOptions) => {
  const { log } = options;
  const tunnels = new Map<string, Tunnel>();
  const idle = new Map<string, { since: number; pooled: Pooled }[]>();
  let posting: Promise<unknown> = Promise.resolve();

  const sendOne = async (frames: Frame[]) => {
    try {
      await options.post(frames);
    } catch (error) {
      log(`lost a post: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const post = (frames: Frame[]) => {
    posting = posting.then(async () => {
      await sendOne(frames);

      return null;
    });
  };

  const reply = (tunnel: Tunnel, message: BridgeMessage) => {
    if (tunnel.closed) {
      return;
    }

    const frames = dataFrames(tunnel.id, tunnel.next, encodeMessage(message));
    tunnel.next += frames.length;
    post(frames);
  };

  const release = async (tunnel: Tunnel) => {
    const pooled = tunnel.connection;
    tunnel.connection = null;

    if (pooled === null) {
      return;
    }

    try {
      await pooled.sql.unsafe("ROLLBACK");
      await pooled.sql.unsafe("RESET ALL");
      idle.set(pooled.key, [...(idle.get(pooled.key) ?? []), { pooled, since: Date.now() }]);
    } catch {
      await pooled.sql.end({ timeout: 0 }).catch(() => null);
    }
  };

  const close = (tunnel: Tunnel, reason: CloseReason | null, tellServer = true) => {
    if (tunnel.closed) {
      return;
    }

    tunnel.closed = true;
    tunnel.running?.cancel();
    tunnels.delete(tunnel.id);

    if (tellServer) {
      post([closeFrame(tunnel.id, tunnel.next, reason)]);
      tunnel.next += 1;
    }

    const seconds = ((Date.now() - tunnel.openedAt) / 1000).toFixed(1);
    log(
      `closed ${short(tunnel.id)} after ${seconds}s, ${tunnel.statements} statements${reason === null ? "" : `: ${reason.message}`}`,
    );
    tunnel.queue = tunnel.queue.then(async () => {
      await release(tunnel);

      return null;
    });
  };

  const connectionFor = async (login: BridgedLogin, readOnly: boolean) => {
    const key = JSON.stringify([login, readOnly]);
    const kept = idle.get(key)?.pop();

    if (kept !== undefined) {
      return kept.pooled;
    }

    const address = await resolveTarget(login.host);
    const password = await options.passwords.lookup(login);

    return {
      hadPassword: password !== null,
      key,
      login,
      sql: connectTo(address, login, password, readOnly),
    } satisfies Pooled;
  };

  const failConnecting = (
    tunnel: Tunnel,
    error: Error,
    pooled: Pooled | null,
    login: BridgedLogin,
  ) => {
    const reason = closeReasonOf(error, login, pooled?.hadPassword ?? true);

    if (
      error instanceof postgres.PostgresError &&
      reason.code !== "AUTH" &&
      reason.code !== NEEDS_SECRETS
    ) {
      reply(tunnel, { error: serverErrorOf(error), results: [], type: "failed" });
      close(tunnel, null);

      return;
    }

    close(tunnel, reason);
  };

  const begin = async (tunnel: Tunnel, message: Extract<ServerMessage, { type: "begin" }>) => {
    if (message.readOnlySource && message.mode === "read_write") {
      reply(tunnel, { error: readOnlyRefusal, results: [], type: "failed" });
      close(tunnel, null);

      return;
    }

    try {
      const pooled = await connectionFor(message.login, message.readOnlySource);
      tunnel.connection = pooled;
      await pooled.sql.unsafe(
        `BEGIN ${message.mode === "read_only" ? "READ ONLY" : "READ WRITE"} ISOLATION LEVEL READ COMMITTED`,
      );
      log(
        `opened ${short(tunnel.id)}: ${message.mode === "read_only" ? "reads" : "writes"} on ${message.login.database} at ${message.login.host}:${message.login.port} as ${message.login.user}`,
      );
    } catch (error) {
      const pooled = tunnel.connection;
      tunnel.connection = null;
      await pooled?.sql.end({ timeout: 0 }).catch(() => null);
      failConnecting(
        tunnel,
        error instanceof Error ? error : new Error(String(error)),
        pooled,
        message.login,
      );
    }
  };

  const runStatements = async (
    tunnel: Tunnel,
    sql: Connection,
    message: Extract<ServerMessage, { type: "run" }>,
  ) => {
    const results: StatementResult[] = [];

    const runFrom: (index: number) => Promise<boolean> = async (index) => {
      const statement = message.statements[index];

      if (statement === undefined) {
        return false;
      }

      const { result, stop } = await execute(sql, statement, tracking(tunnel));
      tunnel.statements += 1;
      results.push(result);

      return stop || (await runFrom(index + 1));
    };

    if (await runFrom(0)) {
      return results;
    }

    if (message.end !== null) {
      await sql.unsafe(message.end === "commit" ? "COMMIT" : "ROLLBACK");
    }

    return results;
  };

  const run = async (tunnel: Tunnel, message: Extract<ServerMessage, { type: "run" }>) => {
    const sql = tunnel.connection?.sql;

    if (sql === undefined || tunnel.closed) {
      return;
    }

    const results: StatementResult[] = [];

    try {
      results.push(...(await runStatements(tunnel, sql, message)));
      reply(tunnel, { results, type: "results" });
    } catch (error) {
      if (error instanceof postgres.PostgresError) {
        reply(tunnel, { error: serverErrorOf(error), results, type: "failed" });
      } else {
        const failure = error instanceof Error ? error : new Error(String(error));
        const pooled = tunnel.connection;
        await pooled?.sql.end({ timeout: 0 }).catch(() => null);
        tunnel.connection = null;
        close(
          tunnel,
          pooled === null
            ? { code: "LOST", message: failure.message }
            : closeReasonOf(failure, pooled.login, pooled.hadPassword),
        );
      }
    } finally {
      tunnel.running = null;
    }
  };

  const copy = async (tunnel: Tunnel, job: CopyJob) => {
    const outcome = await options.copy(job);

    if (outcome === "accepted") {
      reply(tunnel, { type: "accepted" });
      log(`started copy ${short(job.copy)}: ${job.tables.length} tables`);
    } else {
      reply(tunnel, {
        error: { code: "XX000", message: outcome.message },
        results: [],
        type: "failed",
      });
      log(`refused copy ${short(job.copy)}: ${outcome.message}`);
    }
  };

  const keep = async (tunnel: Tunnel, message: Extract<ServerMessage, { type: "password" }>) => {
    const { login } = message;

    try {
      await options.passwords.keep(login, message.password);
      reply(tunnel, { type: "accepted" });
      log(
        `kept the password for ${login.user} on ${login.database} at ${login.host}:${login.port}`,
      );
    } catch (error) {
      reply(tunnel, {
        error: { code: "XX000", message: error instanceof Error ? error.message : String(error) },
        results: [],
        type: "failed",
      });
    }
  };

  const handle = async (tunnel: Tunnel, message: ServerMessage) => {
    switch (message.type) {
      case "begin": {
        await begin(tunnel, message);
        break;
      }

      case "run": {
        await run(tunnel, message);
        break;
      }

      case "copy": {
        await copy(tunnel, message.job);
        break;
      }

      case "password": {
        await keep(tunnel, message);
        break;
      }

      case "cancel": {
        break;
      }

      default: {
        message satisfies never;
      }
    }
  };

  const receive = (tunnel: Tunnel, frame: Frame) => {
    tunnel.lastActive = Date.now();

    if (frame.kind === "close") {
      close(tunnel, null, false);

      return;
    }

    if (frame.kind !== "data") {
      return;
    }

    for (const raw of tunnel.read(frame.payload)) {
      const message = serverMessageSchema.parse(raw);

      if (message.type === "cancel") {
        tunnel.running?.cancel();
      } else {
        tunnel.queue = tunnel.queue.then(async () => {
          await handle(tunnel, message);

          return null;
        });
      }
    }
  };

  const route = (frame: Frame) => {
    let tunnel = tunnels.get(frame.tunnel);

    if (tunnel === undefined) {
      if (frame.kind !== "open" || frame.seq !== 0) {
        if (frame.kind !== "close") {
          post([
            closeFrame(frame.tunnel, 0xff_ff_ff_ff, {
              code: "LOST",
              message: "The bridge restarted.",
            }),
          ]);
        }

        return;
      }

      tunnel = {
        closed: false,
        connection: null,
        id: frame.tunnel,
        lastActive: Date.now(),
        next: 0,
        openedAt: Date.now(),
        order: frameOrder(),
        queue: Promise.resolve(),
        read: messageReader(),
        running: null,
        statements: 0,
      };
      tunnels.set(frame.tunnel, tunnel);
    }

    try {
      for (const ready of tunnel.order(frame)) {
        receive(tunnel, ready);
      }
    } catch (error) {
      close(tunnel, {
        code: "LOST",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const sweep = () => {
    const now = Date.now();

    for (const tunnel of tunnels.values()) {
      if (now - tunnel.lastActive > IDLE_TUNNEL_MS) {
        close(tunnel, { code: "IDLE", message: "idle for 10 minutes" });
      }
    }

    for (const [key, list] of idle) {
      const fresh = list.filter((entry) => now - entry.since < IDLE_CONNECTION_MS);

      for (const stale of list.filter((entry) => !fresh.includes(entry))) {
        void stale.pooled.sql.end({ timeout: 1 });
      }

      idle.set(key, fresh);
    }
  };

  const stop = async () => {
    const open = [...tunnels.values()];

    for (const tunnel of open) {
      tunnel.next = 0xff_ff_ff_ff;
      close(tunnel, { code: "STOPPED", message: "The bridge stopped." });
    }

    await posting;
    await Promise.all(open.map(async (tunnel) => await tunnel.queue));
    await Promise.all(
      [...idle.values()]
        .flat()
        .map(async (entry) => await entry.pooled.sql.end({ timeout: 1 }).catch(() => null)),
    );
    idle.clear();
  };

  return { open: () => tunnels.size, route, stop, sweep };
};
