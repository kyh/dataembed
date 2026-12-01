import { codePointsOf } from "../code-points.ts";

/** Where in a query Postgres found an error: its line, as written, and the column under it. */
export interface ErrorLocation {
  /** Characters before the error on its line. */
  column: number;
  /** From 1. */
  line: number;
  text: string;
  /** Where the error is in the query, in UTF-16 units: a textarea's selection index. */
  offset: number;
}

/** The line of `text` that `offset` (UTF-16 units) falls on, and the column there. */
export const locationAt = (text: string, offset: number) => {
  const before = text.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEnd = text.indexOf("\n", before.length);
  const lineBefore = before.slice(lineStart);

  return {
    column: codePointsOf(lineBefore).length,
    line: before.split("\n").length,
    offset: before.length,
    text: text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd),
  } satisfies ErrorLocation;
};

/**
 * The line of `sql` that `position` (Postgres's, in characters from 1) falls on; end of input, one
 * past the last character, is just past the last word. Null when it falls outside the query.
 */
export const errorLocation = (sql: string, position: number) => {
  const characters = codePointsOf(sql);

  if (position < 1 || position > characters.length + 1) {
    return null;
  }

  const at = position > characters.length ? codePointsOf(sql.trimEnd()).length + 1 : position;

  return locationAt(sql, characters.slice(0, at - 1).join("").length);
};
