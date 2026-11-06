/**
 * What an attribute's values allow — written, sorted, filtered — decided once. The record service
 * enforces these rules (`splitValues`, `sourceSortsOf`, `sourceFilterOf`), saved views keep only
 * what they allow (the contract's `sanitizeViewConfig`, on the same `isColumnAttribute` and
 * `isFilterableAttribute`), and `toAttribute` hands them to every client (`writable`, `sortable`,
 * `filterVariant`), so the grid, record pages and agents offer exactly what a call would take.
 */
import type { AttributeCapabilities } from "@repo/contract/crm/attribute-schema";
import { isColumnAttribute, isFilterableAttribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow } from "./dto";
import type { ColumnAttributeRow } from "./metadata";

/** A record write: of a new record, or of an existing one. */
export type WriteMode = "create" | "update";

/**
 * Live attributes: overlay ones, and column ones whose column still exists (what a query can
 * filter by: `isFilterableAttribute`).
 */
export const isLive = (row: AttributeRow) => isFilterableAttribute(row);

/**
 * Records sort by an attribute only when its values are in a column of the table, still there,
 * and its type sorts (json and references don't; a type no longer registered doesn't either).
 */
export const isSortable = (row: AttributeRow): row is ColumnAttributeRow =>
  isColumnAttribute(row) && registeredFieldType(row.type)?.sortable === true;

/**
 * Why a write can't set an attribute's value, whatever the object allows: a system or read-only
 * column, a key column of an existing record, or a column gone from the table. Null when it can.
 */
export const valueWriteRefusal = (row: AttributeRow, mode: WriteMode): string | null => {
  if (row.isSystem || row.isReadOnly) {
    return `${row.label} is read-only.`;
  }
  if (mode === "update" && row.isPrimaryKey) {
    return `${row.label} is part of the record's key and can't be changed.`;
  }
  return isLive(row) ? null : `${row.label} no longer exists in the source table.`;
};

/** What the object lets a write do: its key, and what its source and role allow. */
type ObjectAccess = Pick<CrmObject, "canInsert" | "canUpdate" | "primaryKey">;

/**
 * Whether a write of `mode` may set the attribute's value on the object now. Creating needs the
 * object to take new records; updating needs a key, and for a column the object's `canUpdate`
 * (overlay values live in our database, so they update on a read-only source too).
 */
const isWritable = (row: AttributeRow, object: ObjectAccess, mode: WriteMode) => {
  if (valueWriteRefusal(row, mode) !== null) {
    return false;
  }
  if (mode === "create") {
    return object.canInsert;
  }
  return object.primaryKey !== null && (row.storage === "overlay" || object.canUpdate);
};

/**
 * What an attribute's values allow on its object, as clients are told. An overlay attribute's
 * filter runs in our database by record id, so it needs the object's key.
 */
export const capabilitiesOf = (row: AttributeRow, object: ObjectAccess): AttributeCapabilities => {
  const filterable =
    isColumnAttribute(row) || (row.storage === "overlay" && object.primaryKey !== null);
  return {
    filterVariant: filterable ? (registeredFieldType(row.type)?.filterVariant ?? null) : null,
    sortable: isSortable(row),
    writable: {
      create: isWritable(row, object, "create"),
      update: isWritable(row, object, "update"),
    },
  };
};
