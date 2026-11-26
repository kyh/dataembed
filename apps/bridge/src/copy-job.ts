import { once } from "node:events";
import { pipeline } from "node:stream/promises";

import type {
  CopyJob,
  CopyReport,
  CopySide,
  RemoteLogin,
} from "@repo/contract/bridge/bridge-protocol";

import type { Connection } from "./database";
import { connectTo, destroyConnection, EXTENDED } from "./database";
import { resolveRemote, resolveTarget } from "./host-check";
import type { PasswordVault } from "./passwords";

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
  passwords: PasswordVault;
  /** Posts to the server's `/api/bridge/copy`; a login report answers the other side's login. */
  report: (report: CopyReport, signal?: AbortSignal) => Promise<RemoteLogin | null>;
}

const singleCopy = (text: string) => text.startsWith("COPY ") && !text.includes(";");

const stoppedError = () => new Error(STOPPED_COPY);

const unlessStopped = async <T>(work: () => Promise<T>, signal: AbortSignal) => {
  if (signal.aborted) {
    throw stoppedError();
  }

  const running = work();
  const settled = new AbortController();
  void running.catch(() => null);

  try {
    return await Promise.race([
      running,
      once(signal, "abort", { signal: settled.signal }).then(() => {
        throw stoppedError();
      }),
    ]);
  } finally {
    settled.abort();
  }
};

const openSide = async (
  context: CopyContext,
  job: CopyJob,
  side: CopySide,
  opened: Opened,
  signal: AbortSignal,
) => {
  const readOnly = opened.source === null;

  const keep = (connection: Connection) => {
    if (readOnly) {
      opened.source = connection;
    } else {
      opened.target = connection;
    }

    return connection;
  };

  if (side.kind === "bridge") {
    const address = await unlessStopped(() => resolveTarget(side.login.host), signal);
    const password = await unlessStopped(() => context.passwords.lookup(side.login), signal);

    return keep(connectTo(address, side.login, password, readOnly));
  }

  const remote = await unlessStopped(
    () => context.report({ copy: job.copy, kind: "login" }, signal),
    signal,
  );

  if (remote === null) {
    throw new Error("The server sent no login for the copy's other side.");
  }

  const address = await unlessStopped(
    () => resolveRemote(remote.host, context.allowPrivateRemote),
    signal,
  );

  const { password, ...login } = remote;

  return keep(connectTo(address, login, password, readOnly));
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

const reporter = (context: CopyContext, job: CopyJob, signal: AbortSignal) => {
  const rows: (number | null)[] = job.tables.map(() => null);
  let sent = 0;

  const progress = (force = false) => {
    if (force || Date.now() - sent >= PROGRESS_EVERY_MS) {
      sent = Date.now();
      void context
        .report({ copy: job.copy, kind: "progress", rows: [...rows] }, signal)
        .catch(() => null);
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
    // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
    await target.unsafe(statement, [], EXTENDED);
  }

  for (const [index, table] of job.tables.entries()) {
    onRows(index, 0);
    // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
    const reading = await source.unsafe(table.out).readable();
    // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
    const writing = await target.unsafe(table.into).writable();
    // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
    await pipeline(
      reading,
      countingRows((rows) => onRows(index, rows)),
      writing,
    );
  }

  for (const statement of job.after) {
    // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
    await target.unsafe(statement, [], EXTENDED);
  }

  await target.unsafe("COMMIT");
};

const ended = (connections: readonly (Connection | null)[]) =>
  Promise.all(connections.map((connection) => connection && destroyConnection(connection)));

const failureOf = (error: Error | null) => error?.message ?? "The copy failed.";

interface Opened {
  source: Connection | null;
  target: Connection | null;
}

const openBoth = async (
  context: CopyContext,
  job: CopyJob,
  opened: Opened,
  signal: AbortSignal,
) => {
  if (!job.tables.every((table) => singleCopy(table.out) && singleCopy(table.into))) {
    throw new Error("A copy's rows move only by single COPY statements.");
  }

  const source = await openSide(context, job, job.source, opened, signal);
  const target = await openSide(context, job, job.target, opened, signal);

  await unlessStopped(
    () =>
      source.unsafe(
        `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = ${job.statementTimeoutMs}`,
      ),
    signal,
  );

  return { source, target };
};

/**
 * A table copy on this computer, with no time limit but the statements': the source read in one
 * snapshot, the target written in one transaction. Nothing waits before it is the caller's to
 * stop: `accepted` answers once both sides connected (or why not), and `running` ends when the
 * copy does, having told the server how, once: copied, failed, or stopped. When `signal` aborts,
 * at any step, connecting included, its connections close at once (the target's transaction rolls
 * back) and it ends as stopped.
 */
export const startCopy = (context: CopyContext, job: CopyJob, signal: AbortSignal) => {
  const opened: Opened = { source: null, target: null };

  const stop = () => {
    void ended([opened.source, opened.target]);
  };

  signal.addEventListener("abort", stop, { once: true });

  const connecting = openBoth(context, job, opened, signal);

  const accept = async () => {
    try {
      await connecting;

      return "accepted" as const;
    } catch (error) {
      return new Error(
        signal.aborted ? STOPPED_COPY : failureOf(error instanceof Error ? error : null),
      );
    }
  };

  const accepted = accept();

  const run = async () => {
    const progress = reporter(context, job, signal);
    let failure: string | null = null;

    try {
      const answer = await accepted;

      if (answer instanceof Error) {
        throw answer;
      }

      const sides = await connecting;
      await runRows(sides.source, sides.target, job, progress.onRows);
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

  return { accepted, running: run() };
};
