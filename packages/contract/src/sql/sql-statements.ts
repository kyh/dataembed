import { PostgreSQL } from "@codemirror/lang-sql";

/** One statement of the editor's text, and where it starts there (UTF-16 units). */
export interface SqlStatement {
  from: number;
  sql: string;
}

export interface EditorSelection {
  from: number;
  to: number;
}

const trimmedAt = (document: string, from: number, to: number) => {
  const text = document.slice(from, to);
  const sql = text.trim();

  return sql === "" ? null : { from: from + text.indexOf(sql), sql };
};

/** Postgres's statements in `document`, in order: comments and blank space between them left out. */
export const statementsOf = (document: string) => {
  const statements: SqlStatement[] = [];
  const cursor = PostgreSQL.language.parser.parse(document).topNode.cursor();

  if (!cursor.firstChild()) {
    return statements;
  }

  do {
    const statement =
      cursor.name === "Statement" ? trimmedAt(document, cursor.from, cursor.to) : null;

    if (statement) {
      statements.push(statement);
    }
  } while (cursor.nextSibling());

  return statements;
};

/**
 * What Run runs: the selection as it is, or else the statement the caret is in, or the last one
 * before it, or the first after it. Null when there is none.
 */
export const statementAt = (document: string, { from, to }: EditorSelection) => {
  if (from !== to) {
    return trimmedAt(document, Math.min(from, to), Math.max(from, to));
  }

  const statements = statementsOf(document);

  return statements.findLast((statement) => statement.from <= from) ?? statements.at(0) ?? null;
};
