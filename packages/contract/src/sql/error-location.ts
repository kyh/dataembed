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

/**
 * The line of `sql` that `position` (Postgres's, in characters from 1) falls on; end of input, one
 * past the last character, is just past the last word. Null when it falls outside the query.
 */
export const errorLocation = (sql: string, position: number): ErrorLocation | null => {
  // Postgres counts characters; a string's index counts UTF-16 units (an emoji is two).
  const characters = [...sql];
  if (position < 1 || position > characters.length + 1) {
    return null;
  }
  // Pointing at trailing blank lines would show an empty line under the caret.
  const at = position > characters.length ? [...sql.trimEnd()].length + 1 : position;
  const before = characters.slice(0, at - 1).join("");
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEnd = sql.indexOf("\n", before.length);
  const lineBefore = before.slice(lineStart);
  return {
    column: [...lineBefore].length,
    line: before.split("\n").length,
    offset: before.length,
    text: sql.slice(lineStart, lineEnd === -1 ? undefined : lineEnd),
  };
};
