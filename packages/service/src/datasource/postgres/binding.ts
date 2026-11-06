/**
 * Resolving names against an `ObjectBinding`. Every identifier the compiler emits goes through
 * here: it must name a column of the binding, and that column's cast must be allowlisted. A
 * column's cast and ordering come from its `sourceType` (`pgColumnOf`), never from the binding.
 */
import { createHash } from "node:crypto";

import { validationError } from "../errors";
import type { ColumnBinding, ObjectBinding } from "../source";
import { qualifiedName, quoteIdent } from "./sql";
import { isAllowedCast, pgTypeInfo } from "./type-map";

/** A bound column with what Postgres statements need of its type. */
export type PgColumn = ColumnBinding & {
  /**
   * Allowlisted SQL type for `$n::<cast>` parameters: a builtin name (`text`, `numeric`,
   * `uuid`, `timestamptz`, …) or a quoted enum (`"public"."deal_stage"`). Built by our code from
   * the source type, never spliced from server-provided text.
   */
  cast: string;
  /**
   * Order and compare by the column's text (`col::text`) instead of its own operators: set for
   * types whose ordering a text parameter can't reproduce (citext compares case-insensitively,
   * name in the C collation), so ORDER BY and keyset cursors always agree.
   */
  orderAsText: boolean;
};

/** What a source type gives every column of it, by source type (types repeat across columns). */
const typeFacts = new Map<string, Pick<PgColumn, "cast" | "orderAsText">>();

/** A column with its type's cast and ordering (see `PgColumn`). */
export const pgColumnOf = (column: ColumnBinding): PgColumn => {
  let facts = typeFacts.get(column.sourceType);
  if (!facts) {
    const { cast, orderAsText = false } = pgTypeInfo(column.sourceType);
    facts = { cast, orderAsText };
    typeFacts.set(column.sourceType, facts);
  }
  return { ...column, ...facts };
};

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
export const comparableOf = (column: PgColumn): Comparable => {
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
export const keyComparableOf = (column: PgColumn): Comparable =>
  column.isArray
    ? { cast: "text", expression: `${quoteIdent(column.column)}::text`, isArray: false }
    : comparableOf(column);

/** A column's value as selected: text for scalars, JSON text of element texts for arrays. */
export const selectTextOf = (column: ColumnBinding) => {
  const identifier = quoteIdent(column.column);
  return column.isArray ? `array_to_json(${identifier}::text[])::text` : `${identifier}::text`;
};
