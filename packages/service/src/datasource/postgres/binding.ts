/**
 * Resolving names against an `ObjectBinding`. Every identifier the compiler emits goes through
 * here: it must name a column of the binding, and that column's cast must be allowlisted.
 */
import { createHash } from "node:crypto";

import type { ColumnBinding, ObjectBinding } from "../adapter";
import { validationError } from "../errors";
import { qualifiedName, quoteIdent } from "./sql";
import { isAllowedCast } from "./type-map";

/** How a column is compared and ordered: the SQL expression and the cast for bound values. */
export interface Comparable {
  cast: string;
  expression: string;
  isArray: boolean;
}

export const tableOf = (object: ObjectBinding) => qualifiedName(object.schema, object.table);

/**
 * An advisory key (`pg_advisory_xact_lock(bigint)`) named by `name`: the first 8 bytes, signed,
 * of its sha256, so different names practically never share one.
 */
export const advisoryKeyOf = (name: string) =>
  createHash("sha256").update(name).digest().readBigInt64BE(0);

/**
 * The object's advisory key on its source: its quoted table name's (`advisoryKeyOf`), so every
 * writer of one table meets on one key, whichever workspace it writes for.
 */
export const objectKeyOf = (object: ObjectBinding) => advisoryKeyOf(tableOf(object));

/** The binding's column named `name`; throws for names not in the binding or bad casts. */
export const columnOf = (object: ObjectBinding, name: string) => {
  const column = object.columns.find((candidate) => candidate.column === name);
  if (!column) {
    throw validationError(`Unknown column "${name}".`, name);
  }
  if (!isAllowedCast(column.cast)) {
    throw validationError(`Column "${name}" has an unsupported type.`, name);
  }
  return column;
};

/** Key columns in order, or null for an object without a key. */
export const keyColumnsOf = (object: ObjectBinding) =>
  object.primaryKey === null || object.primaryKey.length === 0
    ? null
    : object.primaryKey.map((name) => columnOf(object, name));

/**
 * The expression used to compare and order a column. Types we do not model (`other`), json and
 * text types with an ordering of their own (citext, name) compare by their text, so ORDER BY and
 * the keyset predicate use one ordering; everything else natively, so indexes apply and values
 * from the database (cursor values, record ids) cast back exactly.
 */
export const comparableOf = (column: ColumnBinding): Comparable => {
  const identifier = quoteIdent(column.column);
  if (column.kind === "other" || column.kind === "json" || column.orderAsText) {
    return { cast: "text", expression: `${identifier}::text`, isArray: false };
  }
  return { cast: column.cast, expression: identifier, isArray: column.isArray };
};

/**
 * How a key column is compared and ordered. Like `comparableOf`, except array-valued keys compare
 * by text, so a list of key values is always a flat array.
 */
export const keyComparableOf = (column: ColumnBinding): Comparable =>
  column.isArray
    ? { cast: "text", expression: `${quoteIdent(column.column)}::text`, isArray: false }
    : comparableOf(column);

/** A column's value as selected: text for scalars, JSON text of element texts for arrays. */
export const selectTextOf = (column: ColumnBinding) => {
  const identifier = quoteIdent(column.column);
  return column.isArray ? `array_to_json(${identifier}::text[])::text` : `${identifier}::text`;
};
