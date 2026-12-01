import { validationError } from "./errors.ts";
import type { ColumnBinding, ObjectBinding } from "./source.ts";
import { qualifiedName, quoteIdent } from "./sql.ts";
import { pgTypeInfo } from "./type-map.ts";

export type PgColumn = ColumnBinding & {
  /** Built by our code from the source type, never spliced from server-provided text. */
  cast: string;
  orderAsText: boolean;
};

const typeFacts = new Map<string, Pick<PgColumn, "cast" | "orderAsText">>();

export const pgColumnOf = (column: ColumnBinding) => {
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

export const columnOf = (object: ObjectBinding, name: string) => {
  const bound = object.columns.find((candidate) => candidate.column === name);

  if (!bound) {
    throw validationError(`Unknown column "${name}".`, name);
  }

  return pgColumnOf(bound);
};

export const keyColumnsOf = (object: ObjectBinding) =>
  object.keyColumns === null ? null : object.keyColumns.map((name) => columnOf(object, name));

export const comparableOf = (column: PgColumn) => {
  const identifier = quoteIdent(column.column);

  if (column.kind === "other" || column.kind === "json" || column.orderAsText) {
    return { cast: "text", expression: `${identifier}::text`, isArray: false } satisfies Comparable;
  }

  return { cast: column.cast, expression: identifier, isArray: column.isArray };
};

/** Array-valued keys compare by text, so a list of key values is always a flat array. */
export const keyComparableOf = (column: PgColumn) =>
  (column.isArray
    ? { cast: "text", expression: `${quoteIdent(column.column)}::text`, isArray: false }
    : comparableOf(column)) satisfies Comparable;

export const selectTextOf = (column: ColumnBinding) => {
  const identifier = quoteIdent(column.column);

  return column.isArray ? `array_to_json(${identifier}::text[])::text` : `${identifier}::text`;
};
