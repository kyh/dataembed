import { pipeline } from "node:stream/promises";

import type {
  BridgedLogin,
  CopyJob,
  CopyReport,
  CopySide,
  RemoteLogin,
} from "@repo/contract/bridge/bridge-protocol";

import type { Connection } from "./database";
import { connectTo, destroyConnection, EXTENDED } from "./database";
import { resolveRemote, resolveTarget } from "./host-check";
import type { PasswordLookup } from "./sessions";

const PROGRESS_EVERY_MS = 1000;
const HEARTBEAT_MS = 60_000;
const LINE_FEED = 0x0a;

/** What a copy the bridge stopped tells the server, and the copy's page shows. */
export const STOPPED_COPY =
  "The bridge stopped during the copy: run it again once the bridge runs.";

export interface CopyContext {
  /** A copy's other side may be on a private network only when this computer's owner says so. */
  allowPrivateRemote: boolean;
  log: (line: string) => void;
  passwordFor: PasswordLookup;
  /** Posts to the server's `/api/bridge/copy`; a login report answers the other side's login. */
  report: (report: CopyReport) => Promise<RemoteLogin | null>;
  target: { host: string; port: number };
}

const singleCopy = (text: string) => text.startsWith("COPY ") && !text.includes(";");

const openSide = async (context: CopyContext, job: CopyJob, side: CopySide, readOnly: boolean) => {
  if (side.kind === "bridge") {
    const address = await resolveTarget(context.target.host);
    const password = await context.passwordFor(side.login);

    return connectTo({ ...context.target, address }, side.login, password, readOnly);
  }

  const remote = await context.report({ copy: job.copy, kind: "login" });

  if (remote === null) {
    throw new Error("The server sent no login for the copy's other side.");
  }

  const address = await resolveRemote(remote.host, context.allowPrivateRemote);
  const { host, password, port, ...rest } = remote;
  const login: BridgedLogin = rest;

  return connectTo({ address, host, port }, login, password, readOnly);
};

const countingRows = (onRows: (rows: number) => void) =>
  async function* count(chunks: AsyncIterable<Buffer>) {
    let rows = 0;

    for await (const chunk of chunks) {
      rows += chunk.reduce((lines, byte) => lines + (byte === LINE_FEED ? 1 : 0), 0);
      onRows(rows);
      yield chunk;
    }
  };

const reporter = (context: CopyContext, job: CopyJob) => {
  const rows: (number | null)[] = job.tables.map(() => null);
  let sent = 0;

  const progress = (force = false) => {
    if (force || Date.now() - sent >= PROGRESS_EVERY_MS) {
      sent = Date.now();
      void context.report({ copy: job.copy, kind: "progress", rows: [...rows] }).catch(() => null);
    }
  };

  const heartbeat = setInterval(() => progress(true), HEARTBEAT_MS);
  heartbeat.unref();

  return {
    finish: async (error: string | null) => {
      clearInterval(heartbeat);
      await context.report({ copy: job.copy, error, kind: "finished", rows: [...rows] });
    },
    onRows: (index: number, count: number) => {
      rows[index] = count;
      progress(count === 0);
    },
  };
};

const runRows = async (
  source: Connection,
  target: Connection,
  job: CopyJob,
  onRows: (index: number, rows: number) => void,
) => {
  await target.unsafe("BEGIN");
  await target.unsafe(`SET LOCAL statement_timeout = ${job.statementTimeoutMs}`);

  for (const statement of job.before) {
    await target.unsafe(statement, [], EXTENDED);
  }

  for (const [index, table] of job.tables.entries()) {
    onRows(index, 0);
    const reading = await source.unsafe(table.out).readable();
    const writing = await target.unsafe(table.into).writable();
    await pipeline(
      reading,
      countingRows((rows) => onRows(index, rows)),
      writing,
    );
  }

  for (const statement of job.after) {
    await target.unsafe(statement, [], EXTENDED);
  }

  await target.unsafe("COMMIT");
};

const ended = (connections: readonly (Connection | null)[]) =>
  Promise.all(connections.map((connection) => connection && destroyConnection(connection)));

const failureOf = (error: Error | null) => error?.message ?? "The copy failed.";

/**
 * A table copy on this computer, with no time limit but the statements': the source read in one
 * snapshot, the target written in one transaction. It answers once both sides connected; then
 * `running` runs on, reporting each table's rows and then how it ended, until it ends or `signal`
 * aborts: then its connections close at once, so the target's transaction rolls back, and the
 * server hears it stopped.
 */
export const startCopy = async (context: CopyContext, job: CopyJob, signal: AbortSignal) => {
  if (!job.tables.every((table) => singleCopy(table.out) && singleCopy(table.into))) {
    return new Error("A copy's rows move only by single COPY statements.");
  }

  let source: Connection | null = null;
  let target: Connection | null = null;

  try {
    source = await openSide(context, job, job.source, true);
    target = await openSide(context, job, job.target, false);
    signal.throwIfAborted();
    await source.unsafe(
      `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = ${job.statementTimeoutMs}`,
    );
  } catch (error) {
    await ended([source, target]);

    return new Error(
      signal.aborted ? STOPPED_COPY : failureOf(error instanceof Error ? error : null),
    );
  }

  const opened = { source, target };
  const progress = reporter(context, job);

  const stop = () => {
    void ended([opened.source, opened.target]);
  };

  signal.addEventListener("abort", stop, { once: true });

  const run = async () => {
    let failure: string | null = null;

    try {
      await runRows(opened.source, opened.target, job, progress.onRows);
      context.log(`copy ${job.copy.slice(0, 8)} done`);
    } catch (error) {
      failure = signal.aborted ? STOPPED_COPY : failureOf(error instanceof Error ? error : null);
      context.log(`copy ${job.copy.slice(0, 8)} failed: ${failure}`);
    } finally {
      signal.removeEventListener("abort", stop);
      await ended([opened.source, opened.target]);
    }

    try {
      await progress.finish(failure);
    } catch (error) {
      context.log(
        `couldn't tell the server how copy ${job.copy.slice(0, 8)} ended: ${failureOf(error instanceof Error ? error : null)}`,
      );
    }
  };

  return { running: run() };
};
