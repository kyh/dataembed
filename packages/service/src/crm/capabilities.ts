// Decided once: the record service enforces these rules and every client is handed them, so the
// grid, record pages and agents offer exactly what a call would take.
import type { AttributeCapabilities } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import type {
  CrmObject,
  ObjectCapability,
  WriteAccess,
  WriteRefusal,
} from "@repo/contract/object/object-schema";
import { objectCapabilitySchema } from "@repo/contract/object/object-schema";

import { registeredFieldType } from "../plugins/registry";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { badRequest, forbidden, tableChanged } from "./errors";

export type WriteMode = "create" | "update";

type ObjectTable = Pick<ObjectRow, "labelPlural" | "sourceSchema" | "sourceTable">;

/** The stored grants are the database's as of the last sync; only this module reads them. */
type ObjectFacts = ObjectTable &
  Pick<
    ObjectRow,
    "canDelete" | "canInsert" | "canUpdate" | "drift" | "primaryKey" | "relationKind"
  >;

const tableName = (object: ObjectTable) => `${object.sourceSchema}.${object.sourceTable}`;

export const tableGoneMessage = (object: ObjectTable) =>
  `The table ${tableName(object)} is gone from its database: ${object.labelPlural.toLowerCase()} show again once a sync finds it.`;

const relationRefusal = (kind: ObjectRow["relationKind"]): string | null => {
  switch (kind) {
    // postgres_fdw commits the remote side before the local COMMIT, so a write couldn't be all or
    // none with ours.
    case "foreign_table": {
      return "is a foreign table, which dataembed only reads";
    }
    case "materialized_view": {
      return "is a materialized view, which Postgres can't write to";
    }
    case "partitioned_table":
    case "table":
    case "view": {
      return null;
    }
    default: {
      return kind satisfies never;
    }
  }
};

const GRANT_VERBS = {
  delete: "delete",
  insert: "add",
  update: "edit",
} as const satisfies Record<ObjectCapability, string>;

const orList = (words: readonly string[]) => {
  const last = words.at(-1) ?? "";
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${last}` : last;
};

const refuseAll = (refusal: WriteRefusal): CrmObject["writeAccess"] => {
  const refused: WriteAccess = { allowed: false, ...refusal };
  return { delete: refused, insert: refused, update: refused };
};

/** Whether the object's rows take each write, and why not; recomputed on every projection. */
export const writeAccessOf = (
  object: ObjectFacts,
  source: Pick<DataSourceRow, "accessMode">,
): CrmObject["writeAccess"] => {
  if (object.drift === "missing") {
    return refuseAll({ message: tableGoneMessage(object), reason: "table_missing" });
  }
  const relation = relationRefusal(object.relationKind);
  if (relation !== null) {
    return refuseAll({
      message: `${tableName(object)} ${relation}.`,
      reason: "relation_read_only",
    });
  }
  if (!canWriteRows(source.accessMode)) {
    return refuseAll({
      message:
        "Its data source is connected read-only: an admin allows writes in Settings → Data sources.",
      reason: "source_read_only",
    });
  }
  const granted: Record<ObjectCapability, boolean> = {
    delete: object.canDelete,
    insert: object.canInsert,
    update: object.canUpdate,
  };
  const refused = objectCapabilitySchema.options.filter((write) => !granted[write]);
  const view = object.relationKind === "view" ? " (or the view isn't updatable)" : "";
  const notPermitted: WriteRefusal = {
    message: `The database doesn't let dataembed's user ${orList(refused.map((write) => GRANT_VERBS[write]))} rows in ${tableName(object)}${view}: grant it in Postgres, then sync the data source.`,
    reason: "not_permitted",
  };
  if (refused.length === objectCapabilitySchema.options.length) {
    return refuseAll(notPermitted);
  }
  if (object.primaryKey === null || object.primaryKey.length === 0) {
    return refuseAll({
      message: `${object.labelPlural} has no key, so its records can't be opened or changed: an owner or admin sets one in Settings → Objects.`,
      reason: "no_key",
    });
  }
  const answer = (write: ObjectCapability): WriteAccess =>
    granted[write] ? { allowed: true } : { allowed: false, ...notPermitted };
  return { delete: answer("delete"), insert: answer("insert"), update: answer("update") };
};

const REFUSED_VERBS = {
  delete: "deleted",
  insert: "created",
  update: "edited",
} as const satisfies Record<ObjectCapability, string>;

export const assertCan = (
  object: Pick<CrmObject, "labelPlural" | "writeAccess">,
  write: ObjectCapability,
) => {
  const access = object.writeAccess[write];
  if (access.allowed) {
    return;
  }
  const message = `Records of ${object.labelPlural} can't be ${REFUSED_VERBS[write]}. ${access.message}`;
  switch (access.reason) {
    case "table_missing": {
      throw tableChanged(message);
    }
    case "no_key": {
      throw badRequest(message);
    }
    case "not_permitted":
    case "relation_read_only":
    case "source_read_only": {
      throw forbidden(message);
    }
    default: {
      throw access.reason satisfies never;
    }
  }
};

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

const OBJECT_WRITE = {
  create: "insert",
  update: "update",
} as const satisfies Record<WriteMode, ObjectCapability>;

const isWritable = (row: AttributeRow, object: Pick<CrmObject, "writeAccess">, mode: WriteMode) =>
  valueWriteRefusal(row, mode) === null && object.writeAccess[OBJECT_WRITE[mode]].allowed;

export const capabilitiesOf = (
  row: AttributeRow,
  object: Pick<CrmObject, "writeAccess">,
): AttributeCapabilities => {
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
