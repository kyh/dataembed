import type { Scope } from "@repo/contract/access";
import { scopeReaches } from "@repo/contract/access";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import { canChangeSchema, canWriteRows } from "@repo/contract/data-source/data-source-schema";
import type {
  CrmObject,
  ObjectCapability,
  WriteAccess,
  WriteRefusal,
} from "@repo/contract/object/object-schema";
import {
  isKeyColumn,
  keylessMessage,
  objectCapabilitySchema,
  refusedWriteMessage,
} from "@repo/contract/object/object-schema";

import { registeredFieldType } from "./field-types";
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

export const tableName = (object: ObjectTable) => `${object.sourceSchema}.${object.sourceTable}`;

export const tableGoneMessage = (object: ObjectTable) =>
  `The table ${tableName(object)} is gone from its database: ${object.labelPlural.toLowerCase()} show again once a sync finds it.`;

const relationRefusal = (kind: ObjectRow["relationKind"]) => {
  switch (kind) {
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

const refuseAll = (refusal: WriteRefusal) => {
  const refused: WriteAccess = { allowed: false, ...refusal };

  return { delete: refused, insert: refused, update: refused };
};

const READ_SCOPE: WriteRefusal = {
  message: "Read-only for you: viewers, and keys or apps with the Read scope, change no records.",
  reason: "read_scope",
};

/** As the caller may write it: a read-scope caller's projection refuses every record write. */
export const forCaller = (caller: { scope: Scope }, object: CrmObject) =>
  scopeReaches(caller.scope, "write") ? object : { ...object, writeAccess: refuseAll(READ_SCOPE) };

/** Whether the object's rows take each write, and why not; recomputed on every projection. */
export const writeAccessOf = (object: ObjectFacts, source: Pick<DataSourceRow, "accessMode">) => {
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

  if (object.primaryKey === null) {
    return refuseAll({ message: keylessMessage(object), reason: "no_key" });
  }

  const answer = (write: ObjectCapability) =>
    (granted[write]
      ? { allowed: true }
      : { allowed: false, ...notPermitted }) satisfies WriteAccess;

  return { delete: answer("delete"), insert: answer("insert"), update: answer("update") };
};

const isTable = (object: Pick<ObjectRow, "relationKind">) =>
  object.relationKind === "table" || object.relationKind === "partitioned_table";

type ColumnsRefusal = "not_a_table" | "schema_access" | "table_missing";

/**
 * Why `schema.change` can't add columns to the object's table, or null when it can. Decided here
 * alone: an object's `takesColumns` is this answer, and the change is refused by it.
 */
export const columnsRefusalOf = (
  object: Pick<ObjectRow, "drift" | "relationKind">,
  source: Pick<DataSourceRow, "accessMode">,
) => {
  if (object.drift === "missing") {
    return "table_missing" satisfies ColumnsRefusal | null;
  }

  if (!isTable(object)) {
    return "not_a_table" satisfies ColumnsRefusal | null;
  }

  return (
    canChangeSchema(source.accessMode) ? null : "schema_access"
  ) satisfies ColumnsRefusal | null;
};

export const takesColumnsOf = (
  object: Pick<ObjectRow, "drift" | "relationKind">,
  source: Pick<DataSourceRow, "accessMode">,
) => columnsRefusalOf(object, source) === null;

export const assertCan = (
  object: Pick<CrmObject, "labelPlural" | "writeAccess">,
  write: ObjectCapability,
) => {
  const access = object.writeAccess[write];

  if (access.allowed) {
    return;
  }

  const message = refusedWriteMessage(object, write, access);

  switch (access.reason) {
    case "table_missing": {
      throw tableChanged(message);
    }

    case "no_key": {
      throw badRequest(message);
    }

    case "not_permitted":
    case "read_scope":
    case "relation_read_only":
    case "source_read_only": {
      throw forbidden(message);
    }

    default: {
      throw access.reason satisfies never;
    }
  }
};

export const isSortable = (row: AttributeRow) =>
  hasLiveColumn(row) && registeredFieldType(row.type)?.sortable === true;

export const valueWriteRefusal = (
  row: AttributeRow,
  object: Pick<ObjectRow, "primaryKey">,
  mode: WriteMode,
) => {
  if (row.isReadOnly) {
    return `${row.label} is read-only.`;
  }

  if (mode === "update" && isKeyColumn(object, row.columnName)) {
    return `${row.label} is part of the record's key and can't be changed.`;
  }

  return null;
};

const OBJECT_WRITE = {
  create: "insert",
  update: "update",
} as const satisfies Record<WriteMode, ObjectCapability>;

type ObjectWrites = Pick<CrmObject, "primaryKey" | "writeAccess">;

const isWritable = (row: AttributeRow, object: ObjectWrites, mode: WriteMode) =>
  hasLiveColumn(row) &&
  valueWriteRefusal(row, object, mode) === null &&
  object.writeAccess[OBJECT_WRITE[mode]].allowed;

export const capabilitiesOf = (row: AttributeRow, object: ObjectWrites) => {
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
