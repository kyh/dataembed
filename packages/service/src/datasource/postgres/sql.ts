/**
 * Building blocks for SQL we send to customer databases: identifier quoting, LIKE escaping,
 * array literals and a parameter list. Every value is bound as a text parameter and cast in SQL
 * (`$1::text::int4`), so postgres.js never picks a serializer from the server-described type
 * (its date and json serializers would rewrite our strings).
 */
import { validationError } from "../errors";

/** A statement ready for `sql.unsafe(text, params)`. */
export interface SqlQuery {
  params: SqlParam[];
  text: string;
}

/** Every parameter is text (or NULL); SQL casts it to the column type. */
export type SqlParam = string | null;

/** The escape character for LIKE patterns; `!` avoids backslash/standard_conforming_strings. */
export const LIKE_ESCAPE = "!";

/**
 * Quotes an identifier: wraps it in double quotes and doubles embedded ones. Rejects empty names
 * and NUL. Never use postgres.js `sql(name)` for names: it splits on dots.
 */
export const quoteIdent = (name: string) => {
  if (name.length === 0 || name.includes("\0")) {
    throw validationError("Invalid SQL identifier.");
  }
  return `"${name.replaceAll('"', '""')}"`;
};

export const qualifiedName = (schema: string, table: string) =>
  `${quoteIdent(schema)}.${quoteIdent(table)}`;

/**
 * A string literal for SQL that carries no parameters: `E'…'` with backslashes and quotes
 * escaped, read the same whatever `standard_conforming_strings` says. Rejects NUL.
 */
export const quoteLiteral = (text: string) => {
  if (text.includes("\0")) {
    throw validationError("Invalid SQL literal.");
  }
  return `E'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
};

/** Escapes `%`, `_` and the escape character itself for `LIKE … ESCAPE '!'`. */
export const escapeLike = (text: string) => text.replaceAll(/[!%_]/gu, (match) => `!${match}`);

const quoteArrayElement = (element: string) =>
  `"${element.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** A one-dimensional Postgres array literal, every element quoted (`{"a",NULL,"b \"c\""}`). */
export const arrayLiteral = (elements: readonly SqlParam[]) =>
  `{${elements.map((element) => (element === null ? "NULL" : quoteArrayElement(element))).join(",")}}`;

/** Collects parameters for one statement and hands out `$n` placeholders. */
export interface ParamList {
  /** Binds `value` as text and casts it: `$n::text`, `$n::text::<cast>`, `$n::text::<cast>[]`. */
  bind: (value: SqlParam, cast: string, isArray?: boolean) => string;
  /** Binds a list as an array literal cast to `<cast>[]`. */
  bindList: (values: readonly SqlParam[], cast: string) => string;
  readonly values: SqlParam[];
}

export const createParamList = (): ParamList => {
  const values: SqlParam[] = [];
  const bind = (value: SqlParam, cast: string, isArray = false) => {
    values.push(value);
    const placeholder = `$${values.length}::text`;
    if (isArray) {
      return `${placeholder}::${cast}[]`;
    }
    return cast === "text" ? placeholder : `${placeholder}::${cast}`;
  };
  const bindList = (list: readonly SqlParam[], cast: string) =>
    bind(arrayLiteral(list), cast, true);
  return { bind, bindList, values };
};
