// Every client-facing shape is built field by field, never a row returned whole: that keeps
// `data_source.secrets` on the server, whatever the contract's outputs strip.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View } from "@repo/contract/crm/view-schema";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isKeyColumn, toKeyColumns } from "@repo/contract/object/object-schema";
import type { attribute, crmObject, dataSource, view } from "@repo/db/drizzle-schema";

import { capabilitiesOf, writeAccessOf } from "./capabilities";
import { healthOf } from "./source-health";

export type AttributeRow = typeof attribute.$inferSelect;
export type DataSourceRow = typeof dataSource.$inferSelect;
export type ObjectRow = typeof crmObject.$inferSelect;
export type ViewRow = typeof view.$inferSelect;

export const toCrmObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const object: CrmObject = {
    approxRows: row.approxRows,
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
    primaryKey: toKeyColumns(row.primaryKey ?? []),
    slug: row.slug,
    sourceSchema: row.sourceSchema,
    sourceTable: row.sourceTable,
    writeAccess: writeAccessOf(row, source),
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
    isPrimaryKey: isKeyColumn(object, row.columnName),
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

/** An object with its attributes, each projected against it (`isPrimaryKey`, capabilities). */
export const toObjectSchema = (rows: {
  attributes: readonly AttributeRow[];
  dataSource: Pick<DataSourceRow, "accessMode">;
  object: ObjectRow;
}) => {
  const object = toCrmObject(rows.object, rows.dataSource);
  return { attributes: rows.attributes.map((row) => toAttribute(row, object)), object };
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
    checkedAt: row.checkedAt.toISOString(),
    connection: connection ? connectionOfStored(row.connection) : null,
    createdAt: row.createdAt.toISOString(),
    health: healthOf(row),
    id: row.id,
    introspectedAt: row.introspectedAt?.toISOString() ?? null,
    name: row.name,
    objectCount: counts.objects,
    sample: row.sampleBuiltAt === null ? null : { builtAt: row.sampleBuiltAt.toISOString() },
    schemas: row.schemas,
    secretsSet: row.secrets !== null,
  };
  return projected;
};
