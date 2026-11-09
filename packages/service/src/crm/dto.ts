// Every client-facing shape is built field by field, never a row returned whole: that keeps
// `data_source.secrets` on the server, whatever the contract's outputs strip.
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

/** A read-only data source turns every write off, so changing the access mode applies at once. */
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

/** `connection: false` (members) nulls where it connects, keeping what it is and how it's doing. */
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
