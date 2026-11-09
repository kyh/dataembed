// Every identifier the compiler emits goes through here: it must name a column of the binding, and
// that column's cast must be allowlisted.
import { createHash } from "node:crypto";

import { validationError } from "./errors";
import type { ColumnBinding, ObjectBinding } from "./source";
import { qualifiedName, quoteIdent } from "./sql";
import { isAllowedCast, pgTypeInfo } from "./type-map";

export type PgColumn = ColumnBinding & {
  /** Built by our code from the source type, never spliced from server-provided text. */
  cast: string;
  // Set for types whose ordering a text parameter can't reproduce (citext, name in the C collation),
  // so ORDER BY and keyset cursors always agree.
  orderAsText: boolean;
};

const typeFacts = new Map<string, Pick<PgColumn, "cast" | "orderAsText">>();

export const pgColumnOf = (column: ColumnBinding): PgColumn => {
  let facts = typeFacts.get(column.sourceType);
  if (!facts) {
    const { cast, orderAsText = false } = pgTypeInfo(column.sourceType);
    facts = { cast, orderAsText };
    typeFacts.set(column.sourceType, facts);
  }
  return { ...column, ...facts };
};

export interface Comparable {
  cast: string;
  expression: string;
  isArray: boolean;
}

export const tableOf = (object: ObjectBinding) => qualifiedName(object.schema, object.table);

/** The first 8 bytes of its sha256, so different names practically never share one. */
export const advisoryKeyOf = (name: string) =>
  createHash("sha256").update(name).digest().readBigInt64BE(0);

export const columnOf = (object: ObjectBinding, name: string): PgColumn => {
  const bound = object.columns.find((candidate) => candidate.column === name);
  if (!bound) {
    throw validationError(`Unknown column "${name}".`, name);
  }
  const column = pgColumnOf(bound);
  if (!isAllowedCast(column.cast)) {
    throw validationError(`Column "${name}" has an unsupported type.`, name);
  }
  return column;
};

export const keyColumnsOf = (object: ObjectBinding) =>
  object.primaryKey === null || object.primaryKey.length === 0
    ? null
    : object.primaryKey.map((name) => columnOf(object, name));

// Native where it can be, so indexes apply and database values cast back exactly; types with an
// ordering of their own (citext, name), json and unmodelled ones compare by their text.
export const comparableOf = (column: PgColumn): Comparable => {
  const identifier = quoteIdent(column.column);
  if (column.kind === "other" || column.kind === "json" || column.orderAsText) {
    return { cast: "text", expression: `${identifier}::text`, isArray: false };
  }
  return { cast: column.cast, expression: identifier, isArray: column.isArray };
};

/** Array-valued keys compare by text, so a list of key values is always a flat array. */
export const keyComparableOf = (column: PgColumn): Comparable =>
  column.isArray
    ? { cast: "text", expression: `${quoteIdent(column.column)}::text`, isArray: false }
    : comparableOf(column);

export const selectTextOf = (column: ColumnBinding) => {
  const identifier = quoteIdent(column.column);
  return column.isArray ? `array_to_json(${identifier}::text[])::text` : `${identifier}::text`;
};
