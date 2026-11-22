import { z } from "zod";

export const MAX_SQL_CONDITION_LENGTH = 2000;

/** Served once in `workspace.describe`, so the tools that take a filter needn't repeat it. */
export const SQL_CONDITION_HELP =
  'A condition can also be a Postgres boolean expression over the object\'s columns, by column name: { sql: "amount > 1000 AND closed_at IS NULL" }. It only reads (it runs in a read-only transaction), takes no ; or $1/? placeholders, and is refused in any write.';

const IDENTIFIER_CHAR = /[\p{L}\p{N}_$]/u;

type Scan = { end: number; ok: true } | { ok: false; problem: string };

const UNCLOSED_QUOTE = "A quote isn't closed.";

const quotedEnd = (text: string, start: number, quote: string, backslashes: boolean) => {
  let at = start + 1;

  while (at < text.length) {
    const char = text[at];

    if (backslashes && char === "\\") {
      at += 2;
    } else if (char === quote && text[at + 1] === quote) {
      at += 2;
    } else if (char === quote) {
      return { end: at + 1, ok: true } satisfies Scan;
    } else {
      at += 1;
    }
  }

  return { ok: false, problem: UNCLOSED_QUOTE } satisfies Scan;
};

const blockCommentEnd = (text: string, start: number) => {
  let depth = 0;
  let at = start;

  while (at < text.length) {
    if (text.startsWith("/*", at)) {
      depth += 1;
      at += 2;
    } else if (text.startsWith("*/", at)) {
      depth -= 1;
      at += 2;

      if (depth === 0) {
        return { end: at, ok: true } satisfies Scan;
      }
    } else {
      at += 1;
    }
  }

  return { ok: false, problem: "A comment isn't closed." } satisfies Scan;
};

const startsEscapeString = (text: string, at: number) => {
  const prefix = text[at - 1];

  return (
    (prefix === "e" || prefix === "E") && (at < 2 || !IDENTIFIER_CHAR.test(text[at - 2] ?? ""))
  );
};

const skipped = (text: string, at: number) => {
  const char = text[at] ?? "";

  if (char === "'") {
    return quotedEnd(text, at, "'", startsEscapeString(text, at));
  }

  if (char === '"') {
    return quotedEnd(text, at, '"', false);
  }

  if (text.startsWith("--", at)) {
    const newline = text.indexOf("\n", at);

    return { end: newline === -1 ? text.length : newline, ok: true } satisfies Scan;
  }

  if (text.startsWith("/*", at)) {
    return blockCommentEnd(text, at);
  }

  return null;
};

const balanceProblem = (text: string) => {
  let depth = 0;
  let at = 0;

  while (at < text.length) {
    const skip = skipped(text, at);

    if (skip !== null && !skip.ok) {
      return skip.problem;
    }

    if (skip === null) {
      const char = text[at];

      if (char === "$") {
        return "Dollar quoting isn't taken: quote text with '…'.";
      }

      depth += char === "(" ? 1 : 0;
      depth -= char === ")" ? 1 : 0;

      if (depth < 0) {
        return "A ) closes nothing.";
      }

      at += 1;
    } else {
      at = skip.end;
    }
  }

  return depth === 0 ? null : "A ( isn't closed.";
};

/**
 * Why a SQL condition is refused before Postgres sees it, or null. As Tamery does, `;`, `?` and
 * `$1` are refused anywhere; its parentheses must balance outside quotes and comments, so it can't
 * close the parentheses it is wrapped in.
 */
export const sqlConditionProblem = (sql: string) => {
  if (sql.includes(";")) {
    return "A SQL condition is one expression: it takes no ;.";
  }

  if (sql.includes("?") || /\$\d/u.test(sql)) {
    return "A SQL condition takes no placeholders ($1 or ?): write the values in it.";
  }

  return balanceProblem(sql);
};

/** A Postgres boolean expression over the object's columns: reads only, never a write's filter. */
export const sqlConditionSchema = z.object({
  sql: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SQL_CONDITION_LENGTH)
    .superRefine((sql, ctx) => {
      const problem = sqlConditionProblem(sql);

      if (problem !== null) {
        ctx.addIssue({ code: "custom", message: problem });
      }
    })
    .describe("A Postgres boolean expression over the object's columns"),
});

export type SqlCondition = z.infer<typeof sqlConditionSchema>;

export const isSqlCondition = <T extends object>(entry: SqlCondition | T): entry is SqlCondition =>
  "sql" in entry;
