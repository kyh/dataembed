import type { BridgeStatement, StatementResult } from "@repo/contract/bridge/bridge-protocol";
import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import pTimeout from "p-timeout";
import postgres from "postgres";

import { isConnectionState, toDataSourceError } from "./driver-error.ts";
import { timeoutError } from "./errors.ts";
import {
  DEADLINE_GRACE_MS,
  localSetting,
  MIN_STATEMENT_TIMEOUT_MS,
  sessionSettings,
  SQL_STATEMENT_TIMEOUT_MS,
} from "./limits.ts";
import { StatementRefusalError } from "./statement-refusal.ts";

export const MAX_SQL_CELL_CHARS = 10_000;

/** The characters of every cell together: a response stays well within a serverless body limit. */
export const MAX_SQL_RESULT_CHARS = 2_000_000;

/** The driver holds a whole batch before it's cut, so a batch of wide rows must stay small. */
export const SQL_BATCH_ROWS = 100;
const SQL_LOCK_TIMEOUT_MS = 2000;

const READ_ONLY_SQL = "25006";
const QUERY_CANCELED = "57014";
const SYNTAX_ERROR = "42601";
const UNDEFINED_PARAMETER = "42P02";
const PARSE_ROUTINE = "exec_parse_message";

/**
 * Its message is the server's own (the caller wrote the query); `position` counts characters from
 * 1 of its statement.
 */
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

const consoleOpening = (timeoutMs: number) =>
  `SELECT ${sessionSettings({ lockTimeoutMs: SQL_LOCK_TIMEOUT_MS, statementTimeoutMs: timeoutMs })
    .map(([name, value]) => localSetting(name, value))
    .join(", ")}`;

const cellText = (value: string | null) =>
  value === null || value.length <= MAX_SQL_CELL_CHARS
    ? { cut: false, text: value }
    : { cut: true, text: value.slice(0, MAX_SQL_CELL_CHARS) };

const textRows = (rowCap: number, charCap: number) => {
  const rows: (string | null)[][] = [];
  let full = false;
  let truncated = false;
  let size = 0;

  const add = (raw: readonly (string | null)[]) => {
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

const collected = (result: StatementResult, rowCap: number, charCap = MAX_SQL_RESULT_CHARS) => {
  const rows = textRows(rowCap, charCap);

  for (const cells of result.rows) {
    if (!rows.add(cells)) {
      break;
    }
  }

  const kept = rows.result();

  return { rows: kept.rows, truncated: kept.truncated || result.truncated };
};

const TYPE_NAMES_SQL =
  "SELECT t::text AS oid, format_type(t, NULL) AS name FROM unnest($1::text::oid[]) AS t";

export interface SqlRunOptions {
  /** Values for $1, $2, … in order, as text; none by default. */
  params?: readonly (string | null)[];
  rowCap: number;
  /** Aborting it cancels the statement on the server and refuses with SQLSTATE 57014. */
  signal?: AbortSignal;
  timeoutMs: number;
}

const stopped = (signal: AbortSignal | undefined) => signal?.aborted === true;

const stoppedError = () => new SqlError("Stopped.", QUERY_CANCELED);

const parametersRefused = () =>
  new SqlError(
    "Parameters ($1, …) aren't supported: write the values into the query.",
    UNDEFINED_PARAMETER,
  );

const parametersMiscounted = (declared: number, given: number) =>
  new SqlError(
    `The query reads ${String(declared)} parameter${declared === 1 ? "" : "s"} ($1, …) and params holds ${String(given)}: give one value for each.`,
    UNDEFINED_PARAMETER,
  );

/** A statement the console sends: the bridge's, and a budget of characters to stop reading at. */
export type ConsoleStatement = BridgeStatement & { charCap?: number };

/**
 * One console transaction, however its statements reach the database: on a connection of ours or
 * on a bridge's computer. `run` runs a batch in order, as the bridge protocol describes, and a
 * statement the server refuses is a `StatementRefusalError`. `abandon` is for a deadline passed:
 * the connection can't be trusted to answer.
 */
export interface ConsoleTransaction {
  abandon: () => void;
  cancel: () => void;
  close: () => Promise<void> | void;
  run: (statements: readonly ConsoleStatement[]) => Promise<StatementResult[]>;
}

/** Opens a READ ONLY console transaction; nothing is sent before its first `run`. */
export type ConsoleOpener = () => ConsoleTransaction;

const clampedTimeout = (timeoutMs: number) =>
  Math.min(Math.max(MIN_STATEMENT_TIMEOUT_MS, Math.trunc(timeoutMs)), SQL_STATEMENT_TIMEOUT_MS);

const clampedCap = (rowCap: number) => Math.min(Math.max(1, Math.trunc(rowCap)), MAX_SQL_ROWS);

const serverOf = (cause: unknown) =>
  cause instanceof StatementRefusalError ? cause.server : cause;

const inConsoleTransaction = async <T>(
  open: ConsoleOpener,
  { signal, timeoutMs }: Pick<SqlRunOptions, "signal" | "timeoutMs">,
  work: (transaction: ConsoleTransaction, opening: ConsoleStatement) => Promise<T>,
  failure: (cause: unknown) => Error = (cause) => toSqlFailure(serverOf(cause)),
) => {
  if (stopped(signal)) {
    throw stoppedError();
  }

  const timeout = clampedTimeout(timeoutMs);
  const transaction = open();
  const { cancel } = transaction;
  signal?.addEventListener("abort", cancel, { once: true });

  try {
    return await pTimeout(work(transaction, { params: [], text: consoleOpening(timeout) }), {
      fallback: () => {
        transaction.abandon();
        throw timeoutError();
      },
      milliseconds: timeout + DEADLINE_GRACE_MS,
    });
  } catch (error) {
    throw stopped(signal) ? stoppedError() : failure(error);
  } finally {
    signal?.removeEventListener("abort", cancel);
    await transaction.close();
  }
};

const columnsOf = async (transaction: ConsoleTransaction, results: readonly StatementResult[]) => {
  const oids = [...new Set(results.flatMap((result) => result.columns.map(({ type }) => type)))];

  const [named] =
    oids.length === 0
      ? []
      : await transaction.run([{ params: [`{${oids.join(",")}}`], text: TYPE_NAMES_SQL }]);

  const nameOf = new Map(
    (named?.rows ?? []).map(([oid, name]) => [Number(oid), name ?? "unknown"]),
  );

  return (result: StatementResult) =>
    result.columns.map((column) => ({
      name: column.name,
      type: nameOf.get(column.type) ?? "unknown",
    }));
};

const consoleStatement = (text: string, rowCap: number, params: readonly (string | null)[] = []) =>
  ({
    cellChars: MAX_SQL_CELL_CHARS,
    describe: true,
    params: [...params],
    rowCap,
    text,
  }) satisfies ConsoleStatement;

export const runReadOnlySql = async (open: ConsoleOpener, text: string, options: SqlRunOptions) =>
  await inConsoleTransaction(open, options, async (transaction, opening) => {
    const cap = clampedCap(options.rowCap);
    const params = options.params ?? [];

    const [, result] = await transaction.run([
      opening,
      {
        ...consoleStatement(text, cap + 1, params),
        charCap: MAX_SQL_RESULT_CHARS,
        stopAtCap: true,
      },
    ]);

    if (result === undefined) {
      throw parametersRefused();
    }

    if (result.parameters !== params.length) {
      throw parametersMiscounted(result.parameters, params.length);
    }

    const columns = await columnsOf(transaction, [result]);

    return { columns: columns(result), durationMs: result.durationMs, ...collected(result, cap) };
  });

export interface SqlExplainOptions extends Pick<SqlRunOptions, "signal" | "timeoutMs"> {
  analyze: boolean;
}

const shiftedBack = (cause: Error, by: number) =>
  cause instanceof SqlError && cause.position !== null
    ? new SqlError(cause.message, cause.code, Math.max(1, cause.position - by), cause)
    : cause;

/** Postgres's JSON plan as it wrote it, in a READ ONLY transaction that always rolls back. */
export const explainSql = async (
  open: ConsoleOpener,
  text: string,
  { analyze, ...options }: SqlExplainOptions,
) => {
  const prefix = `EXPLAIN (FORMAT JSON${analyze ? ", ANALYZE" : ""}) `;

  return await inConsoleTransaction(
    open,
    options,
    async (transaction, opening) => {
      const [, result] = await transaction.run([
        opening,
        { describe: true, params: [], text: `${prefix}${text}` },
      ]);

      if (result === undefined || result.parameters > 0) {
        throw parametersRefused();
      }

      return result.rows.at(0)?.at(0) ?? "[]";
    },
    (cause) => shiftedBack(toSqlFailure(serverOf(cause)), prefix.length),
  );
};
