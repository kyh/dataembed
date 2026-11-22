import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import type { StatementClass } from "@repo/contract/sql/statement-kind";
import { commandClass, widestClass } from "@repo/contract/sql/statement-kind";
import pTimeout from "p-timeout";
import postgres from "postgres";

import { connectionFailureOf } from "./connect";
import { isConnectionState, toDataSourceError } from "./driver-error";
import { lostCommitError, timeoutError } from "./errors";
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
const INSUFFICIENT_PRIVILEGE = "42501";
const PARSE_ROUTINE = "exec_parse_message";

/**
 * Its message is the server's own (the caller wrote the query); `position` counts characters from
 * 1 of its statement; `statement` is that statement's index in a script, when it failed in one.
 */
export class SqlError extends Error {
  readonly code: string;
  readonly position: number | null;
  readonly statement: number | null;

  constructor(
    message: string,
    code: string,
    position: number | null = null,
    cause?: Error,
    statement: number | null = null,
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = "SqlError";
    this.code = code;
    this.position = position;
    this.statement = statement;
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

export const toSqlFailure = (cause: unknown) => {
  if (cause instanceof SqlError) {
    return cause;
  }

  if (cause instanceof postgres.PostgresError && !isConnectionState(cause)) {
    const position = Math.trunc(Number(cause.position));

    return new SqlError(messageOf(cause), cause.code, position > 0 ? position : null, cause);
  }

  return toDataSourceError(cause);
};

export const consoleOpening = (timeoutMs: number) =>
  `SELECT ${sessionSettings({ lockTimeoutMs: SQL_LOCK_TIMEOUT_MS, statementTimeoutMs: timeoutMs })
    .map(([name, value]) => localSetting(name, value))
    .join(", ")}`;

export type RawRow = readonly (Buffer | null)[];

const cellText = (value: Buffer | null) => {
  if (value === null) {
    return { cut: false, text: null };
  }

  const text = value.toString("utf-8", 0, MAX_SQL_CELL_BYTES);

  return text.length > MAX_SQL_CELL_CHARS || value.length > MAX_SQL_CELL_BYTES
    ? { cut: true, text: text.slice(0, MAX_SQL_CELL_CHARS) }
    : { cut: false, text };
};

export const textRows = (rowCap: number, charCap = MAX_SQL_RESULT_CHARS) => {
  const rows: (string | null)[][] = [];
  let full = false;
  let truncated = false;
  let size = 0;

  const add = (raw: RawRow) => {
    if (!full && rows.length < rowCap) {
      const cells = raw.map(cellText);
      const width = cells.reduce((total, cell) => total + (cell.text?.length ?? 0), 0);

      if (size + width <= charCap) {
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

/** Each column type's name, as format_type writes it: `oid` and `name`, for `typeNameParams`. */
export const TYPE_NAMES_SQL =
  "SELECT t::text AS oid, format_type(t, NULL) AS name FROM unnest($1::text::oid[]) AS t";

export const typeNameParams = (oids: readonly number[]) => [`{${[...new Set(oids)].join(",")}}`];

const typeNames = async (sql: DataSourceSql, oids: number[]) => {
  if (oids.length === 0) {
    return new Map<number, string>();
  }

  const rows = await sql.unsafe<{ name: string | null; oid: string }[]>(
    TYPE_NAMES_SQL,
    typeNameParams(oids),
  );

  return new Map(rows.map((row) => [Number(row.oid), row.name ?? "unknown"]));
};

const columnsOf = async (
  sql: DataSourceSql,
  columns: readonly { name: string; type: number }[],
) => {
  const names = await typeNames(
    sql,
    columns.map((column) => column.type),
  );

  return columns.map((column) => ({
    name: column.name,
    type: names.get(column.type) ?? "unknown",
  }));
};

export interface SqlRunOptions {
  rowCap: number;
  /** Aborting it cancels the statement on the server and refuses with SQLSTATE 57014. */
  signal?: AbortSignal;
  timeoutMs: number;
}

export const stopped = (signal: AbortSignal | undefined) => signal?.aborted === true;

export const stoppedError = () => new SqlError("Stopped.", QUERY_CANCELED);

export const parametersRefused = () =>
  new SqlError(
    "Parameters ($1, …) aren't supported: write the values into the query.",
    UNDEFINED_PARAMETER,
  );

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

type Statements = ReturnType<typeof cancelling>;

export const clampedTimeout = (timeoutMs: number) =>
  Math.min(Math.max(MIN_STATEMENT_TIMEOUT_MS, Math.trunc(timeoutMs)), SQL_STATEMENT_TIMEOUT_MS);

export const clampedCap = (rowCap: number) =>
  Math.min(Math.max(1, Math.trunc(rowCap)), MAX_SQL_ROWS);

type TransactionMode = "READ ONLY" | "READ WRITE";

const inTransaction = async <T>(
  sql: DataSourceSql,
  mode: TransactionMode,
  { signal, timeoutMs }: Pick<SqlRunOptions, "signal" | "timeoutMs">,
  work: (statements: Statements, timeout: number) => Promise<T>,
  failure: (cause: unknown) => Error = toSqlFailure,
) => {
  if (stopped(signal)) {
    throw stoppedError();
  }

  const timeout = clampedTimeout(timeoutMs);
  const statements = cancelling(signal);

  // WARNING: not `sql.begin` (commits work that returns) nor `sql.reserve` (never resolves without `fetch_types`).
  const run = async () => {
    try {
      await statements.track(sql.unsafe(`BEGIN ${mode}; ${consoleOpening(timeout)}`));

      return await work(statements, timeout);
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
    throw stopped(signal) ? stoppedError() : failure(error);
  }
};

const describeWithoutParameters = async (
  statements: Statements,
  sql: DataSourceSql,
  text: string,
) => {
  const { columns, types } = await statements.track(sql.unsafe(text)).describe();

  if (types.length > 0) {
    throw parametersRefused();
  }

  return columns;
};

export const runReadOnlySql = (sql: DataSourceSql, text: string, options: SqlRunOptions) =>
  inTransaction(sql, "READ ONLY", options, async (statements) => {
    const cap = clampedCap(options.rowCap);
    const columns = await describeWithoutParameters(statements, sql, text);
    const collected = textRows(cap);
    const started = performance.now();
    const read = statements.track(sql.unsafe(text).raw());
    await read.cursor(Math.min(cap + 1, SQL_BATCH_ROWS), (batch: readonly RawRow[]) =>
      batch.every((row) => collected.add(row)) ? undefined : sql.CLOSE,
    );
    const durationMs = Math.round(performance.now() - started);

    return { columns: await columnsOf(sql, columns), durationMs, ...collected.result() };
  });

/** A script's statement as the server split it, and where it starts in the script. */
export interface ScriptStatement {
  from: number;
  sql: string;
}

export interface SqlScriptOptions extends SqlRunOptions {
  /** The widest class the caller may run: a command Postgres reports past it rolls the lot back. */
  reach: StatementClass;
}

export const beyondReach = (command: string) =>
  new SqlError(
    `Postgres ran ${command === "" ? "a command" : command}, which this call may not run, so nothing ran.`,
    INSUFFICIENT_PRIVILEGE,
  );

const runScriptStatement = async (
  sql: DataSourceSql,
  statements: Statements,
  text: string,
  { charCap, reach, rowCap }: { charCap: number; reach: StatementClass; rowCap: number },
) => {
  const columns = await describeWithoutParameters(statements, sql, text);
  const started = performance.now();
  const result = await statements.track(sql.unsafe(text).raw());
  const durationMs = Math.round(performance.now() - started);
  const { command } = result;

  if (widestClass([commandClass(command), reach]) !== reach) {
    throw beyondReach(command);
  }

  const collected = textRows(rowCap, charCap);

  for (const row of result) {
    if (!collected.add(row)) {
      break;
    }
  }

  return {
    columns: await columnsOf(sql, columns),
    command,
    durationMs,
    rowCount: Number.isInteger(result.count) ? result.count : null,
    ...collected.result(),
  };
};

export const statementFailure = (index: number | null) => (cause: unknown) => {
  const failure = toSqlFailure(cause);

  return failure instanceof SqlError && failure.statement === null
    ? new SqlError(failure.message, failure.code, failure.position, failure, index)
    : failure;
};

export const commitFailure = (cause: unknown) => {
  const lost = cause instanceof Error ? connectionFailureOf(cause) : null;

  if (lost !== null) {
    return lostCommitError(lost, cause instanceof Error ? cause : undefined);
  }

  return statementFailure(null)(cause);
};

/**
 * Runs the statements in order in one READ WRITE transaction and commits only when every one
 * ran: the first refusal rolls the lot back, naming its statement. Each command Postgres reports
 * is checked against `reach` before the commit, so a statement classified too narrowly can't
 * change more than its caller may.
 */
export const runSqlScript = (
  sql: DataSourceSql,
  script: readonly ScriptStatement[],
  { reach, ...options }: SqlScriptOptions,
) =>
  inTransaction(sql, "READ WRITE", options, async (statements) => {
    const rowCap = clampedCap(options.rowCap);
    const charCap = Math.floor(MAX_SQL_RESULT_CHARS / Math.max(1, script.length));
    const answered = [];

    for (const [index, statement] of script.entries()) {
      try {
        answered.push(
          await runScriptStatement(sql, statements, statement.sql, { charCap, reach, rowCap }),
        );
      } catch (error) {
        throw statementFailure(index)(error);
      }
    }

    if (stopped(options.signal)) {
      throw stoppedError();
    }

    try {
      await statements.track(sql.unsafe("COMMIT"));
    } catch (error) {
      throw commitFailure(error);
    }

    return answered;
  });

export interface SqlExplainOptions extends Pick<SqlRunOptions, "signal" | "timeoutMs"> {
  analyze: boolean;
  /** A statement that writes is analyzed in a READ WRITE transaction, which rolls back. */
  writes: boolean;
}

export const shiftedBack = (cause: Error, by: number) =>
  cause instanceof SqlError && cause.position !== null
    ? new SqlError(cause.message, cause.code, Math.max(1, cause.position - by), cause)
    : cause;

export const explainPrefix = (analyze: boolean) =>
  `EXPLAIN (FORMAT JSON${analyze ? ", ANALYZE" : ""}) `;

/** Postgres's JSON plan as it wrote it; the transaction always rolls back. */
export const explainSql = (
  sql: DataSourceSql,
  text: string,
  { analyze, writes, ...options }: SqlExplainOptions,
) => {
  const prefix = explainPrefix(analyze);
  const explained = `${prefix}${text}`;

  return inTransaction(
    sql,
    analyze && writes ? "READ WRITE" : "READ ONLY",
    options,
    async (statements) => {
      await describeWithoutParameters(statements, sql, explained);
      const [row] = await statements.track(sql.unsafe(explained).raw());

      return row?.[0]?.toString("utf-8") ?? "[]";
    },
    (cause) => shiftedBack(toSqlFailure(cause), prefix.length),
  );
};
