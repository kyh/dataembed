/**
 * Row → contract projections. Contract outputs are compile-time types only (nothing validates
 * them at runtime), so every client-facing shape is built field by field here — a row is never
 * returned whole, which is what keeps `data_source.secrets` from ever leaving the server.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View } from "@repo/contract/crm/view-schema";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { connectionOfStored } from "@repo/contract/data-source/kinds";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordEvent } from "@repo/contract/record/record-schema";
import type { attribute, crmObject, dataSource, recordEvent, view } from "@repo/db/drizzle-schema";

import { capabilitiesOf } from "./capabilities";

export type AttributeRow = typeof attribute.$inferSelect;
export type DataSourceRow = typeof dataSource.$inferSelect;
export type ObjectRow = typeof crmObject.$inferSelect;
export type RecordEventRow = typeof recordEvent.$inferSelect;
export type ViewRow = typeof view.$inferSelect;

/**
 * An object as clients see it. Stored `can*` flags hold what the database role and key allow;
 * a read-only data source turns every write off, so changing the access mode applies at once.
 */
export const toCrmObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const writable = source.accessMode === "read_write" && row.primaryKey !== null;
  const object: CrmObject = {
    approxRows: row.approxRows,
    canDelete: writable && row.canDelete,
    canInsert: writable && row.canInsert,
    canUpdate: writable && row.canUpdate,
    color: row.color,
    dataSourceId: row.dataSourceId,
    description: row.description,
    icon: row.icon,
    id: row.id,
    labelAttributeId: row.labelAttributeId,
    labelPlural: row.labelPlural,
    labelSingular: row.labelSingular,
    origin: row.origin,
    position: row.position,
    primaryKey: row.primaryKey,
    slug: row.slug,
    sourceSchema: row.sourceSchema,
    sourceTable: row.sourceTable,
  };
  return object;
};

/**
 * An attribute as clients see it on its object (`toCrmObject`'s projection), with what its values
 * allow there (`capabilitiesOf`).
 */
export const toAttribute = (row: AttributeRow, object: CrmObject) => {
  const projected: Attribute = {
    ...capabilitiesOf(row, object),
    columnName: row.columnName,
    config: row.config,
    description: row.description,
    drift: row.drift,
    id: row.id,
    isArray: row.isArray,
    isHidden: row.isHidden,
    isNullable: row.isNullable,
    isPrimaryKey: row.isPrimaryKey,
    isReadOnly: row.isReadOnly,
    isSystem: row.isSystem,
    label: row.label,
    objectId: row.objectId,
    position: row.position,
    slug: row.slug,
    sourceType: row.sourceType,
    storage: row.storage,
    type: row.type,
  };
  return projected;
};

/** A view; pass the config already sanitized against the object's attributes. */
/** A view as clients see it: never whose it is, only whether it is the caller's alone. */
export const toView = (row: ViewRow, config: View["config"], typeState: View["typeState"]) => {
  const projected: View = {
    config,
    id: row.id,
    name: row.name,
    objectId: row.objectId,
    personal: row.ownerUserId !== null,
    position: row.position,
    saveTurn: row.saveTurn,
    type: row.type,
    typeState,
  };
  return projected;
};

/**
 * The client-safe data source: no `secrets`, only whether they are stored (`secretsSet`).
 * `connection: false` (members) nulls where it connects (the kind's settings) and keeps what it
 * is and how it's doing.
 */
export const toDataSource = (
  row: DataSourceRow,
  counts: { objects: number; pendingWrites: number },
  { connection }: { connection: boolean },
) => {
  const projected: DataSource = {
    accessMode: row.accessMode,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    connection: connection ? connectionOfStored(row.kind, row.connection) : null,
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    introspectedAt: row.introspectedAt?.toISOString() ?? null,
    kind: row.kind,
    lastError: row.lastError,
    name: row.name,
    objectCount: counts.objects,
    pendingWrites: counts.pendingWrites,
    schemas: row.schemas,
    secretsSet: row.secrets !== null,
    status: row.status,
  };
  return projected;
};

export const toRecordEvent = (row: RecordEventRow) => {
  const projected: RecordEvent = {
    actor: row.actor,
    changes: row.changes,
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    kind: row.kind,
    message: row.message,
    objectId: row.objectId,
    recordId: row.recordId,
  };
  return projected;
};
