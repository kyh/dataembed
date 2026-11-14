// The boundary is the server's: a `READ ONLY` transaction that always rolls back, over the extended
// protocol, whose Parse refuses more than one statement (postgres.js's simple protocol would run
// `COMMIT; DELETE …` whole). The connection then closes, taking any session state with it. READ ONLY
// doesn't stop what a role may do outside the database (`pg_terminate_backend`, dblink): the role
// the source connects as is the real limit. Rows come through a portal in small batches, closed
// past the caps, so a huge result is never fetched.
import type { SqlResult } from "@repo/contract/sql/sql-schema";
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
/** The bytes of a cell decoded at most: a UTF-16 unit is at most three bytes of UTF-8. */
const MAX_SQL_CELL_BYTES = MAX_SQL_CELL_CHARS * 3;
const SQL_LOCK_TIMEOUT_MS = 2000;

const READ_KEYWORDS: ReadonlySet<string> = new Set([
  "explain",
  "select",
  "show",
  "table",
  "values",
  "with",
]);

/** Every other word a Postgres statement starts with: refused as a write, any other as a typo. */
const STATEMENT_KEYWORDS: ReadonlySet<string> = new Set([
  "abort",
  "alter",
  "analyze",
  "begin",
  "call",
  "checkpoint",
  "close",
  "cluster",
  "comment",
  "commit",
  "copy",
  "create",
  "deallocate",
  "declare",
  "delete",
  "discard",
  "do",
  "drop",
  "end",
  "execute",
  "fetch",
  "grant",
  "import",
  "insert",
  "listen",
  "load",
  "lock",
  "merge",
  "move",
  "notify",
  "prepare",
  "reassign",
  "refresh",
  "reindex",
  "release",
  "reset",
  "revoke",
  "rollback",
  "savepoint",
  "security",
  "set",
  "start",
  "truncate",
  "unlisten",
  "update",
  "vacuum",
]);

const READS = "SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW";

/** SQLSTATE of a syntax error: what the server says of more than one statement too. */
const SYNTAX_ERROR = "42601";
const READ_ONLY_SQL = "25006";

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

/** `backslashes`: an `E'…'` string, where a backslash escapes the next character. */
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

interface Token {
  kind: "other" | "parameter" | "semicolon" | "word";
  start: number;
  text: string;
}

interface Lexed {
  end: number;
  token: Token;
}

const otherToken = (text: string, start: number, end: number): Lexed => ({
  end,
  token: { kind: "other", start, text: text.slice(start, end) },
});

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

const startsRead = (token: Token) =>
  token.kind === "word" ? READ_KEYWORDS.has(token.text) : token.text === "(";

/** A pre-check for clear errors only: the server decides what may run. */
export const assertSingleReadStatement = (text: string) => {
  const tokens = tokensOf(text);
  const [first] = tokens;
  if (!first || first.kind === "semicolon") {
    throw new SqlError("Write a query to run.", SYNTAX_ERROR);
  }
  if (first.kind === "word" && STATEMENT_KEYWORDS.has(first.text)) {
    throw new SqlError(
      `Only queries that read run here: ${READS}.`,
      READ_ONLY_SQL,
      positionOf(text, first),
    );
  }
  if (!startsRead(first)) {
    const what =
      first.kind === "word" ? text.slice(first.start, first.start + first.text.length) : "This";
    throw new SqlError(
      `${what} doesn't start a query: start with ${READS}.`,
      SYNTAX_ERROR,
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

const toSqlFailure = (cause: unknown) => {
  if (cause instanceof postgres.PostgresError && !isConnectionState(cause.code)) {
    const position = Math.trunc(Number(cause.position));
    return new SqlError(cause.message, cause.code, position > 0 ? position : null, cause);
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
  timeoutMs: number;
}

// `max: 1` alone lets a plain BEGIN through. The deadline (timeout plus a grace) covers a server that
// ignores `statement_timeout`. No pre-check: callers run `assertSingleReadStatement` first.
export const runReadOnlySql = async (
  sql: DataSourceSql,
  text: string,
  { rowCap, timeoutMs }: SqlRunOptions,
): Promise<SqlResult> => {
  const cap = Math.min(Math.max(1, Math.trunc(rowCap)), MAX_SQL_ROWS);
  const timeout = Math.min(
    Math.max(MIN_STATEMENT_TIMEOUT_MS, Math.trunc(timeoutMs)),
    SQL_STATEMENT_TIMEOUT_MS,
  );
  // Not `sql.begin`, which commits work that returns, nor `sql.reserve`, which never resolves
  // without `fetch_types`: the one connection runs these in order.
  const run = async (): Promise<SqlResult> => {
    try {
      await sql.unsafe(`BEGIN READ ONLY; ${openingStatement(timeout)}`);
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
    return await pTimeout(run(), {
      fallback: () => {
        void sql.end({ timeout: 0 });
        throw timeoutError();
      },
      milliseconds: timeout + DEADLINE_GRACE_MS,
    });
  } catch (error) {
    throw toSqlFailure(error);
  }
};
