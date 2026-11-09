// Decided once: the record service enforces these rules and every client is handed them, so the
// grid, record pages and agents offer exactly what a call would take.
import type { AttributeCapabilities } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow } from "./dto";

export type WriteMode = "create" | "update";

export const isSortable = (row: AttributeRow): boolean =>
  hasLiveColumn(row) && registeredFieldType(row.type)?.sortable === true;

export const valueWriteRefusal = (row: AttributeRow, mode: WriteMode): string | null => {
  if (row.isReadOnly) {
    return `${row.label} is read-only.`;
  }
  if (mode === "update" && row.isPrimaryKey) {
    return `${row.label} is part of the record's key and can't be changed.`;
  }
  return hasLiveColumn(row) ? null : `${row.label} no longer exists in the source table.`;
};

type ObjectAccess = Pick<CrmObject, "canInsert" | "canUpdate" | "primaryKey">;

const isWritable = (row: AttributeRow, object: ObjectAccess, mode: WriteMode) => {
  if (valueWriteRefusal(row, mode) !== null) {
    return false;
  }
  if (mode === "create") {
    return object.canInsert;
  }
  return object.primaryKey !== null && object.canUpdate;
};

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
