/**
 * Row → contract projections. Contract outputs are compile-time types only (nothing validates
 * them at runtime), so every client-facing shape is built field by field here — a row is never
 * returned whole, which is what keeps `data_source.secret` from ever leaving the server.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View } from "@repo/contract/crm/view-schema";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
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
    pgType: row.pgType,
    position: row.position,
    slug: row.slug,
    storage: row.storage,
    type: row.type,
  };
  return projected;
};

/** A view; pass the config already sanitized against the object's attributes. */
export const toView = (row: ViewRow, config: View["config"]) => {
  const projected: View = {
    config,
    id: row.id,
    name: row.name,
    objectId: row.objectId,
    position: row.position,
  };
  return projected;
};

/**
 * The client-safe data source: no `secret`, only whether one is stored (`hasPassword`).
 * `connection: false` (members) nulls where it connects — host, port, database, user and TLS
 * mode — and keeps what it is and how it's doing.
 */
export const toDataSource = (
  row: DataSourceRow,
  counts: { objects: number; pendingWrites: number },
  { connection }: { connection: boolean },
) => {
  const projected: DataSource = {
    accessMode: row.accessMode,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    database: connection ? row.database : null,
    hasPassword: row.secret !== null,
    host: connection ? row.host : null,
    id: row.id,
    introspectedAt: row.introspectedAt?.toISOString() ?? null,
    kind: row.kind,
    lastError: row.lastError,
    name: row.name,
    objectCount: counts.objects,
    pendingWrites: counts.pendingWrites,
    port: connection ? row.port : null,
    schemas: row.schemas,
    sslMode: connection ? row.sslMode : null,
    status: row.status,
    username: connection ? row.username : null,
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
