/**
 * Row → contract projections. Every client-facing shape is built field by field here, never a row
 * returned whole: that is what keeps `data_source.secrets` on the server. The contract's zod
 * outputs strip undeclared keys again, but records' are compile-time types that check nothing.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View } from "@repo/contract/crm/view-schema";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { attribute, crmObject, dataSource, view } from "@repo/db/drizzle-schema";

import { capabilitiesOf } from "./capabilities";

export type AttributeRow = typeof attribute.$inferSelect;
export type DataSourceRow = typeof dataSource.$inferSelect;
export type ObjectRow = typeof crmObject.$inferSelect;
export type ViewRow = typeof view.$inferSelect;

/**
 * An object as clients see it. Stored `can*` flags hold what the database role and key allow;
 * a read-only data source turns every write off, so changing the access mode applies at once.
 */
export const toCrmObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const writable = canWriteRows(source.accessMode) && row.primaryKey !== null;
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
    isHidden: row.isHidden,
    labelAttributeId: row.labelAttributeId,
    labelPlural: row.labelPlural,
    labelSingular: row.labelSingular,
    missing: row.drift === "missing",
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
    hasDefault: row.hasDefault,
    id: row.id,
    isArray: row.isArray,
    isHidden: row.isHidden,
    isNullable: row.isNullable,
    isPrimaryKey: row.isPrimaryKey,
    isReadOnly: row.isReadOnly,
    label: row.label,
    objectId: row.objectId,
    position: row.position,
    slug: row.slug,
    sourceType: row.sourceType,
    type: row.type,
  };
  return projected;
};

/**
 * A view as clients see it: its row, and its type and config as they resolve for the viewer
 * (the config already sanitized against the object's attributes), with the paths that are theirs.
 */
export const toView = (
  row: ViewRow,
  resolved: Pick<View, "config" | "mine" | "type">,
  typeState: View["typeState"],
) => {
  const projected: View = {
    config: resolved.config,
    id: row.id,
    mine: resolved.mine,
    name: row.name,
    objectId: row.objectId,
    position: row.position,
    type: resolved.type,
    typeState,
  };
  return projected;
};

/**
 * The client-safe data source: no `secrets`, only whether they are stored (`secretsSet`).
 * `connection: false` (members) nulls where it connects (its settings) and keeps what it is and
 * how it's doing.
 */
export const toDataSource = (
  row: DataSourceRow,
  counts: { objects: number },
  { connection }: { connection: boolean },
) => {
  const projected: DataSource = {
    accessMode: row.accessMode,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    connection: connection ? connectionOfStored(row.connection) : null,
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    introspectedAt: row.introspectedAt?.toISOString() ?? null,
    lastError: row.lastError,
    name: row.name,
    objectCount: counts.objects,
    sample: row.sampleResetAt === null ? null : { builtAt: row.sampleResetAt.toISOString() },
    schemas: row.schemas,
    secretsSet: row.secrets !== null,
    status: row.status,
  };
  return projected;
};
