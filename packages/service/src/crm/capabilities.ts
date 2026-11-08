/**
 * What an attribute's values allow — written, sorted, filtered — decided once. The record service
 * enforces these rules (`writableValues`, `sourceSortsOf`, `sourceFilterOf`), saved views keep only
 * what they allow (the contract's `sanitizeViewConfig`, on the same `hasLiveColumn`), and
 * `toAttribute` hands them to every client (`writable`, `sortable`, `filterVariant`), so the grid,
 * record pages and agents offer exactly what a call would take.
 */
import type { AttributeCapabilities } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow } from "./dto";

/** A record write: of a new record, or of an existing one. */
export type WriteMode = "create" | "update";

/**
 * Records sort by an attribute only when its column is still in the table and its type sorts
 * (json and references don't; a type no longer registered doesn't either).
 */
export const isSortable = (row: AttributeRow): boolean =>
  hasLiveColumn(row) && registeredFieldType(row.type)?.sortable === true;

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
  return hasLiveColumn(row) ? null : `${row.label} no longer exists in the source table.`;
};

/** What the object lets a write do: its key, and what its source and role allow. */
type ObjectAccess = Pick<CrmObject, "canInsert" | "canUpdate" | "primaryKey">;

/**
 * Whether a write of `mode` may set the attribute's value on the object now. Creating needs the
 * object to take new records; updating needs a key and the object's `canUpdate`.
 */
const isWritable = (row: AttributeRow, object: ObjectAccess, mode: WriteMode) => {
  if (valueWriteRefusal(row, mode) !== null) {
    return false;
  }
  if (mode === "create") {
    return object.canInsert;
  }
  return object.primaryKey !== null && object.canUpdate;
};

/** What an attribute's values allow on its object, as clients are told. */
export const capabilitiesOf = (row: AttributeRow, object: ObjectAccess): AttributeCapabilities => {
  const filterable = hasLiveColumn(row);
  return {
    filterVariant: filterable ? (registeredFieldType(row.type)?.filterVariant ?? null) : null,
    sortable: isSortable(row),
    writable: {
      create: isWritable(row, object, "create"),
      update: isWritable(row, object, "update"),
    },
  };
};
