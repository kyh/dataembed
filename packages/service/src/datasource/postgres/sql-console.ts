/**
 * Read-only SQL that people and agents write (the SQL console, `sql_query`), run against a data
 * source on a connection of its own (`withSideConnection`), never one of its pool's.
 *
 * The boundary is the server's: the statement runs in a `READ ONLY` transaction that always ends
 * in ROLLBACK, over the extended protocol, whose Parse refuses more than one statement
 * (postgres.js sends a statement without parameters over the simple protocol, which runs
 * `COMMIT; DELETE …` whole, unless it is a cursor). The connection then closes, so what a read may
 * still leave on a session (a `set_config(…, false)`, a session advisory lock) goes with it.
 * `assertSingleReadStatement` is only a lexical pre-check that answers the common mistakes before
 * connecting. READ ONLY doesn't stop what a role may do outside the database
 * (`pg_terminate_backend`, dblink): the role the source connects as is the real limit, with the
 * statement timeout and the result caps.
 *
 * Values come back as their text, never parsed by the driver (`raw`), and each column's type as
 * Postgres names it (`format_type`). Rows are read through a portal in small batches, closed once
 * the row past the cap or past the character budget arrives, so a huge result is never fetched to
 * learn that it was more.
 */
import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS } from "@repo/contract/sql/sql-schema";
import postgres from "postgres";

import { withDeadline } from "../../deadline";
import { timeoutError } from "../errors";
import { isConnectionFailure } from "./connect";
import { toDataSourceError } from "./driver-error";
import { DEADLINE_GRACE_MS, LIVENESS_SETTINGS, localSetting } from "./limits";
import type { DataSourceSql } from "./pool-cache";

/** A cell longer than this is cut. */
export const MAX_SQL_CELL_CHARS = 10_000;
/** The characters of every cell together: a response stays well within a serverless body limit. */
export const MAX_SQL_RESULT_CHARS = 2_000_000;
/**
 * Rows fetched per round trip: the driver holds a whole batch before it is cut, so a batch of
 * wide rows must stay small.
 */
export const SQL_BATCH_ROWS = 100;
/** The bytes of a cell decoded at most: a UTF-16 unit is at most three bytes of UTF-8. */
const MAX_SQL_CELL_BYTES = MAX_SQL_CELL_CHARS * 3;
/** How long the statement may run. */
export const SQL_STATEMENT_TIMEOUT_MS = 30_000;
/** How long it may wait for a lock. */
const SQL_LOCK_TIMEOUT_MS = 2000;
/** How long the transaction may sit idle: nothing of ours runs between its statements. */
const SQL_IDLE_TIMEOUT_MS = 5000;

/** The first words a read starts with. */
const READ_KEYWORDS: ReadonlySet<string> = new Set([
  "explain",
  "select",
  "show",
  "table",
  "values",
  "with",
]);

/** SQLSTATE of a syntax error: what the server says of more than one statement too. */
const SYNTAX_ERROR = "42601";
/** SQLSTATE of a write refused by a read-only transaction. */
const READ_ONLY_SQL = "25006";

/**
 * The query was refused, by the pre-check or by the server: its message is the server's own (the
 * caller wrote the query), with the SQLSTATE and, when known, the `position` in the text the error
 * is about (as Postgres counts: characters, from 1).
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

const isSpace = (char: string) => /\s/u.test(char);
const isWordStart = (char: string) => /[\p{L}_]/u.test(char);
const isWordPart = (char: string) => /[\p{L}\p{N}_$]/u.test(char);
const DOLLAR_TAG = /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u;
/** A character outside the BMP: two UTF-16 units, one character to Postgres. */
const ASTRAL = /[\u{10000}-\u{10FFFF}]/gu;

/** The index past a `/* … *\/` comment starting at `start` (they nest); the end when unclosed. */
const pastBlockComment = (text: string, start: number) => {
  let depth = 0;
  let index = start;
  while (index < text.length) {
    if (text.startsWith("/*", index)) {
      depth += 1;
      index += 2;
    } else if (text.startsWith("*/", index)) {
      depth -= 1;
      index += 2;
      if (depth === 0) {
        return index;
      }
    } else {
      index += 1;
    }
  }
  return index;
};

/**
 * The index past a quoted run starting at `start` (`quote` doubled inside it stands for itself;
 * `backslashes`: an `E'…'` string, where a backslash escapes the next character); the end when
 * unclosed.
 */
const pastQuoted = (text: string, start: number, quote: string, backslashes: boolean) => {
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (backslashes && char === "\\") {
      index += 2;
    } else if (char === quote) {
      if (text[index + 1] !== quote) {
        return index + 1;
      }
      index += 2;
    } else {
      index += 1;
    }
  }
  return index;
};

/** A token the pre-check reads: a word (lowercased), a `;`, a parameter (`$1`), or anything else. */
interface Token {
  kind: "other" | "parameter" | "semicolon" | "word";
  /** Its index in the text. */
  start: number;
  text: string;
}

/** A token and the index past it. */
interface Lexed {
  end: number;
  token: Token;
}

const otherToken = (text: string, start: number, end: number): Lexed => ({
  end,
  token: { kind: "other", start, text: text.slice(start, end) },
});

/** The token at `index` (whitespace and comments already skipped). */
const tokenAt = (text: string, index: number): Lexed => {
  const char = text.charAt(index);
  const next = text.charAt(index + 1);
  if (char === ";") {
    return { end: index + 1, token: { kind: "semicolon", start: index, text: char } };
  }
  if (char === "'" || char === '"') {
    return otherToken(text, index, pastQuoted(text, index, char, false));
  }
  if ((char === "e" || char === "E") && next === "'") {
    return otherToken(text, index, pastQuoted(text, index + 1, "'", true));
  }
  if (char === "$" && /\d/u.test(next)) {
    return { end: index + 2, token: { kind: "parameter", start: index, text: char } };
  }
  const tag = char === "$" ? DOLLAR_TAG.exec(text.slice(index))?.[0] : undefined;
  if (tag) {
    const close = text.indexOf(tag, index + tag.length);
    return otherToken(text, index, close === -1 ? text.length : close + tag.length);
  }
  if (isWordStart(char)) {
    let end = index + 1;
    while (end < text.length && isWordPart(text.charAt(end))) {
      end += 1;
    }
    return {
      end,
      token: { kind: "word", start: index, text: text.slice(index, end).toLowerCase() },
    };
  }
  return otherToken(text, index, index + 1);
};

/** Every token of `text` but whitespace and comments, in order. */
const tokensOf = (text: string): Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    if (isSpace(text.charAt(index))) {
      index += 1;
    } else if (text.startsWith("--", index)) {
      const lineEnd = text.indexOf("\n", index);
      index = lineEnd === -1 ? text.length : lineEnd + 1;
    } else if (text.startsWith("/*", index)) {
      index = pastBlockComment(text, index);
    } else {
      const { end, token } = tokenAt(text, index);
      tokens.push(token);
      index = end;
    }
  }
  return tokens;
};

/** A token's place as Postgres counts positions: characters (code points), from 1. */
const positionOf = (text: string, token: Token) =>
  text.slice(0, token.start).replaceAll(ASTRAL, "_").length + 1;

/** Whether a statement starting with `token` reads: a read's keyword, or a parenthesized query. */
const startsRead = (token: Token) =>
  token.kind === "word" ? READ_KEYWORDS.has(token.text) : token.text === "(";

/**
 * Checks that `text` is one statement that reads (it starts with SELECT, WITH, VALUES, TABLE,
 * EXPLAIN, SHOW or a parenthesis; a trailing `;` is fine) and takes no parameters (`$1`), reading
 * past comments, quoted strings and identifiers, and dollar quotes. A `SqlError` says what is
 * wrong, at its position. Only a pre-check for clear errors: the server decides what may run (see
 * the module comment).
 */
export const assertSingleReadStatement = (text: string) => {
  const tokens = tokensOf(text);
  const [first] = tokens;
  if (!first || first.kind === "semicolon") {
    throw new SqlError("Write a query to run.", SYNTAX_ERROR);
  }
  if (!startsRead(first)) {
    throw new SqlError(
      "Only queries that read run here: SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW.",
      READ_ONLY_SQL,
      positionOf(text, first),
    );
  }
  const separator = tokens.find((token) => token.kind === "semicolon");
  if (
    separator &&
    tokens.some((token) => token.kind !== "semicolon" && token.start > separator.start)
  ) {
    throw new SqlError("Run one statement at a time.", SYNTAX_ERROR, positionOf(text, separator));
  }
  const parameter = tokens.find((token) => token.kind === "parameter");
  if (parameter) {
    throw new SqlError(
      "Parameters ($1, …) aren't supported: write the values into the query.",
      SYNTAX_ERROR,
      positionOf(text, parameter),
    );
  }
};

/**
 * A failure of the query as the caller sees it: the server's refusal of what they wrote as a
 * `SqlError` (message, SQLSTATE, position); a broken or refused connection, or a run past the
 * deadline, as a `DataSourceError`, like any source call's.
 */
const toSqlFailure = (cause: unknown) => {
  if (
    cause instanceof postgres.PostgresError &&
    !isConnectionFailure(cause) &&
    !cause.code.startsWith("08") &&
    !cause.code.startsWith("28")
  ) {
    const position = Math.trunc(Number(cause.position));
    return new SqlError(cause.message, cause.code, position > 0 ? position : null, cause);
  }
  return toDataSourceError(cause);
};

/** The transaction's settings, as literals (no parameters: see `transaction.ts`). */
const openingStatement = (timeoutMs: number) => {
  const settings: (readonly [string, string | number])[] = [
    ["statement_timeout", timeoutMs],
    ["lock_timeout", SQL_LOCK_TIMEOUT_MS],
    ["idle_in_transaction_session_timeout", SQL_IDLE_TIMEOUT_MS],
    ...LIVENESS_SETTINGS,
    ["TimeZone", "UTC"],
    ["DateStyle", "ISO, YMD"],
  ];
  return `SELECT ${settings.map(([name, value]) => localSetting(name, value)).join(", ")}`;
};

/** A row as the driver hands it over raw: each value's text bytes, or null. */
type RawRow = readonly (Buffer | null)[];

/** A cell's text, cut at `MAX_SQL_CELL_CHARS` (the result then says it was cut). */
const cellText = (value: Buffer | null) => {
  if (value === null) {
    return { cut: false, text: null };
  }
  const text = value.toString("utf-8", 0, MAX_SQL_CELL_BYTES);
  return text.length > MAX_SQL_CELL_CHARS || value.length > MAX_SQL_CELL_BYTES
    ? { cut: true, text: text.slice(0, MAX_SQL_CELL_CHARS) }
    : { cut: false, text };
};

/**
 * Rows as text, at most `rowCap` rows and `MAX_SQL_RESULT_CHARS` characters: `add` takes each
 * row as it arrives and says whether to read on.
 */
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

/** Each type OID's name as Postgres spells it (`format_type`). */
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
  /** Rows to return at most (at most `MAX_SQL_ROWS`). */
  rowCap: number;
  /** The statement's timeout (at most `SQL_STATEMENT_TIMEOUT_MS`). */
  timeoutMs: number;
}

/**
 * Runs one read-only statement on `sql`, one connection of its own (`max: 1`, which alone lets a
 * plain BEGIN through) that the caller ends afterwards (see the module comment): its columns, at
 * most `rowCap` rows and whether there were more. The server's refusal is a `SqlError`; a lost
 * connection or a run past the deadline (the timeout plus a grace, for a server that ignores
 * `statement_timeout`) a `DataSourceError`. No pre-check: callers run `assertSingleReadStatement`
 * first.
 */
export const runReadOnlySql = async (
  sql: DataSourceSql,
  text: string,
  { rowCap, timeoutMs }: SqlRunOptions,
): Promise<SqlResult> => {
  const cap = Math.min(Math.max(1, Math.trunc(rowCap)), MAX_SQL_ROWS);
  const timeout = Math.min(Math.max(100, Math.trunc(timeoutMs)), SQL_STATEMENT_TIMEOUT_MS);
  // Not `sql.begin`, which commits work that returns, nor `sql.reserve`, which never resolves
  // without `fetch_types`: the one connection runs these in order.
  const run = async (): Promise<SqlResult> => {
    try {
      await sql.unsafe("BEGIN READ ONLY");
      await sql.unsafe(openingStatement(timeout));
      // Described apart: a cursor's result names no columns once it has read more than a batch.
      const { columns } = await sql.unsafe(text).describe();
      const collected = textRows(cap);
      const started = performance.now();
      // A cursor goes over the extended protocol; each batch is cut to text before the next.
      await sql
        .unsafe(text)
        .raw()
        .cursor(Math.min(cap + 1, SQL_BATCH_ROWS), (batch: readonly RawRow[]) =>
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
      // The connection ends after this anyway: a ROLLBACK that fails leaves nothing behind.
      await sql.unsafe("ROLLBACK").catch(() => null);
    }
  };
  try {
    return await withDeadline(run(), timeout + DEADLINE_GRACE_MS, {
      error: timeoutError,
      onExpire: () => {
        void sql.end({ timeout: 0 });
      },
    });
  } catch (error) {
    throw toSqlFailure(error);
  }
};
