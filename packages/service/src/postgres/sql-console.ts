import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import pTimeout from "p-timeout";
import postgres from "postgres";

import { timeoutError } from "./errors";
import { isConnectionState, toDataSourceError } from "./driver-error";
import {
  DEADLINE_GRACE_MS,
  localSetting,
  MIN_STATEMENT_TIMEOUT_MS,
  sessionSettings,
  SQL_STATEMENT_TIMEOUT_MS,
} from "./limits";
import type { DataSourceSql } from "./pool-cache";

export const MAX_SQL_CELL_CHARS = 10_000;

/** The characters of every cell together: a response stays well within a serverless body limit. */
export const MAX_SQL_RESULT_CHARS = 2_000_000;

/** The driver holds a whole batch before it's cut, so a batch of wide rows must stay small. */
export const SQL_BATCH_ROWS = 100;
const MAX_SQL_CELL_BYTES = MAX_SQL_CELL_CHARS * 3;
const SQL_LOCK_TIMEOUT_MS = 2000;

const READ_ONLY_SQL = "25006";
const QUERY_CANCELED = "57014";
const SYNTAX_ERROR = "42601";
const UNDEFINED_PARAMETER = "42P02";
const PARSE_ROUTINE = "exec_parse_message";

/** Its message is the server's own (the caller wrote the query); `position` counts characters from 1. */
export class SqlError extends Error {
  readonly code: string;
  readonly position: number | null;

  constructor(message: string, code: string, position: number | null = null, cause?: Error) {
    super(message, cause ? { cause } : undefined);
    this.name = "SqlError";
    this.code = code;
    this.position = position;
  }
}

const messageOf = (error: postgres.PostgresError) => {
  if (error.code === READ_ONLY_SQL) {
    return `Only queries that read run here: ${error.message}.`;
  }

  if (error.code === SYNTAX_ERROR && error.routine === PARSE_ROUTINE) {
    return "Run one statement at a time.";
  }

  return error.message;
};

const toSqlFailure = (cause: unknown) => {
  if (cause instanceof SqlError) {
    return cause;
  }

  if (cause instanceof postgres.PostgresError && !isConnectionState(cause)) {
    const position = Math.trunc(Number(cause.position));

    return new SqlError(messageOf(cause), cause.code, position > 0 ? position : null, cause);
  }

  return toDataSourceError(cause);
};

const openingStatement = (timeoutMs: number) =>
  `SELECT ${sessionSettings({ lockTimeoutMs: SQL_LOCK_TIMEOUT_MS, statementTimeoutMs: timeoutMs })
    .map(([name, value]) => localSetting(name, value))
    .join(", ")}`;

type RawRow = readonly (Buffer | null)[];

const cellText = (value: Buffer | null) => {
  if (value === null) {
    return { cut: false, text: null };
  }

  const text = value.toString("utf-8", 0, MAX_SQL_CELL_BYTES);

  return text.length > MAX_SQL_CELL_CHARS || value.length > MAX_SQL_CELL_BYTES
    ? { cut: true, text: text.slice(0, MAX_SQL_CELL_CHARS) }
    : { cut: false, text };
};

const textRows = (rowCap: number) => {
  const rows: (string | null)[][] = [];
  let full = false;
  let truncated = false;
  let size = 0;

  const add = (raw: RawRow) => {
    if (!full && rows.length < rowCap) {
      const cells = raw.map(cellText);
      const width = cells.reduce((total, cell) => total + (cell.text?.length ?? 0), 0);

      if (size + width <= MAX_SQL_RESULT_CHARS) {
        size += width;
        truncated ||= cells.some((cell) => cell.cut);
        rows.push(cells.map((cell) => cell.text));

        return true;
      }
    }

    full = true;
    truncated = true;

    return false;
  };

  return { add, result: () => ({ rows, truncated }) };
};

const typeNames = async (sql: DataSourceSql, oids: number[]) => {
  if (oids.length === 0) {
    return new Map<number, string>();
  }

  const rows = await sql.unsafe<{ name: string | null; oid: string }[]>(
    "SELECT t::text AS oid, format_type(t, NULL) AS name FROM unnest($1::text::oid[]) AS t",
    [`{${[...new Set(oids)].join(",")}}`],
  );

  return new Map(rows.map((row) => [Number(row.oid), row.name ?? "unknown"]));
};

export interface SqlRunOptions {
  rowCap: number;
  /** Aborting it cancels the statement on the server and refuses with SQLSTATE 57014. */
  signal?: AbortSignal;
  timeoutMs: number;
}

const stopped = (signal: AbortSignal | undefined) => signal?.aborted === true;

const stoppedError = () => new SqlError("Stopped.", QUERY_CANCELED);

interface Cancellable {
  cancel: () => void;
}

const cancelQuietly = (query: Cancellable) => {
  void Promise.resolve(query.cancel()).catch(() => null);
};

const cancelling = (signal: AbortSignal | undefined) => {
  let running: Cancellable | null = null;

  const cancel = () => {
    if (running) {
      cancelQuietly(running);
    }
  };

  signal?.addEventListener("abort", cancel, { once: true });

  return {
    done: () => signal?.removeEventListener("abort", cancel),
    track: <T extends Cancellable>(query: T) => {
      running = query;

      if (stopped(signal)) {
        cancelQuietly(query);
      }

      return query;
    },
  };
};

export const runReadOnlySql = async (
  sql: DataSourceSql,
  text: string,
  { rowCap, signal, timeoutMs }: SqlRunOptions,
) => {
  if (stopped(signal)) {
    throw stoppedError();
  }

  const cap = Math.min(Math.max(1, Math.trunc(rowCap)), MAX_SQL_ROWS);

  const timeout = Math.min(
    Math.max(MIN_STATEMENT_TIMEOUT_MS, Math.trunc(timeoutMs)),
    SQL_STATEMENT_TIMEOUT_MS,
  );

  const statements = cancelling(signal);

  // WARNING: not `sql.begin` (commits work that returns) nor `sql.reserve` (never resolves without `fetch_types`).
  const run = async () => {
    try {
      await statements.track(sql.unsafe(`BEGIN READ ONLY; ${openingStatement(timeout)}`));
      const described = statements.track(sql.unsafe(text));
      const { columns, types } = await described.describe();

      if (types.length > 0) {
        throw new SqlError(
          "Parameters ($1, …) aren't supported: write the values into the query.",
          UNDEFINED_PARAMETER,
        );
      }

      const collected = textRows(cap);
      const started = performance.now();
      const read = statements.track(sql.unsafe(text).raw());
      await read.cursor(Math.min(cap + 1, SQL_BATCH_ROWS), (batch: readonly RawRow[]) =>
        batch.every((row) => collected.add(row)) ? undefined : sql.CLOSE,
      );
      const durationMs = Math.round(performance.now() - started);

      const names = await typeNames(
        sql,
        columns.map((column) => column.type),
      );

      return {
        columns: columns.map((column) => ({
          name: column.name,
          type: names.get(column.type) ?? "unknown",
        })),
        durationMs,
        ...collected.result(),
      };
    } finally {
      statements.done();
      await sql.unsafe("ROLLBACK").catch(() => null);
    }
  };

  try {
    return await pTimeout(run(), {
      fallback: () => {
        void sql.end({ timeout: 0 });
        throw timeoutError();
      },
      milliseconds: timeout + DEADLINE_GRACE_MS,
    });
  } catch (error) {
    throw stopped(signal) ? stoppedError() : toSqlFailure(error);
  }
};
