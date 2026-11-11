// Every value is bound as text and cast in SQL, so postgres.js never picks a serializer from the
// server-described type (its date and json ones would rewrite our strings).
import { validationError } from "./errors";

export interface SqlQuery {
  params: SqlParam[];
  text: string;
}

export type SqlParam = string | null;

/** The escape character for LIKE patterns; `!` avoids backslash/standard_conforming_strings. */
export const LIKE_ESCAPE = "!";

/** Never use postgres.js `sql(name)` for names: it splits on dots. */
export const quoteIdent = (name: string) => {
  if (name.length === 0 || name.includes("\0")) {
    throw validationError("Invalid SQL identifier.");
  }
  return `"${name.replaceAll('"', '""')}"`;
};

export const qualifiedName = (schema: string, table: string) =>
  `${quoteIdent(schema)}.${quoteIdent(table)}`;

/** Read the same whatever `standard_conforming_strings` says. */
export const quoteLiteral = (text: string) => {
  if (text.includes("\0")) {
    throw validationError("Invalid SQL literal.");
  }
  return `E'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
};

export const escapeLike = (text: string) => text.replaceAll(/[!%_]/gu, (match) => `!${match}`);

const quoteArrayElement = (element: string) =>
  `"${element.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

export const arrayLiteral = (elements: readonly SqlParam[]) =>
  `{${elements.map((element) => (element === null ? "NULL" : quoteArrayElement(element))).join(",")}}`;

/** A text read as `cast`: `text` needs no cast, and a list reads as an array of it. */
export const textAs = (text: string, cast: string, isArray: boolean) => {
  if (isArray) {
    return `${text}::${cast}[]`;
  }
  return cast === "text" ? text : `${text}::${cast}`;
};

export interface ParamList {
  bind: (value: SqlParam, cast: string, isArray?: boolean) => string;
  bindList: (values: readonly SqlParam[], cast: string) => string;
  readonly values: SqlParam[];
}

export const createParamList = (): ParamList => {
  const values: SqlParam[] = [];
  const bind = (value: SqlParam, cast: string, isArray = false) => {
    values.push(value);
    return textAs(`$${values.length}::text`, cast, isArray);
  };
  const bindList = (list: readonly SqlParam[], cast: string) =>
    bind(arrayLiteral(list), cast, true);
  return { bind, bindList, values };
};
