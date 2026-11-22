// WARNING: build every client-facing shape field by field, never a whole row, so `data_source.secrets` stays on the server.
import type { Scope } from "@repo/contract/access";
import type { SourceBridge } from "@repo/contract/bridge/bridge-schema";
import type { View } from "@repo/contract/view/view-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isKeyColumn, toKeyColumns } from "@repo/contract/object/object-schema";
import type { attribute, crmObject, dataSource, view } from "@repo/db/drizzle-schema";

import { capabilitiesOf, forCaller, takesColumnsOf, writeAccessOf } from "./capabilities";
import { sourceHealthOf } from "../data-source/source-health";

export type AttributeRow = typeof attribute.$inferSelect;

export type DataSourceRow = typeof dataSource.$inferSelect;

export type ObjectRow = typeof crmObject.$inferSelect;

export type ViewRow = typeof view.$inferSelect;

export const toCrmObject = (row: ObjectRow, source: Pick<DataSourceRow, "accessMode">) => {
  const object: CrmObject = {
    approxRows: row.approxRows,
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
    takesColumns: takesColumnsOf(row, source),
    writeAccess: writeAccessOf(row, source),
  };

  return object;
};

export const toAttribute = (row: AttributeRow, object: CrmObject) => ({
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
});

interface ObjectSchemaRows {
  attributes: readonly AttributeRow[];
  dataSource: Pick<DataSourceRow, "accessMode">;
  object: ObjectRow;
}

/** An object with its fields, each projected against it (`isPrimaryKey`, capabilities). */
export const toObjectSchema = (rows: ObjectSchemaRows) => {
  const object = toCrmObject(rows.object, rows.dataSource);

  return { attributes: rows.attributes.map((row) => toAttribute(row, object)), object };
};

/** As the caller may write it: no record write for a read-scope caller, its fields included. */
export const toCallerObjectSchema = (caller: { scope: Scope }, rows: ObjectSchemaRows) => {
  const object = forCaller(caller, toCrmObject(rows.object, rows.dataSource));

  return { attributes: rows.attributes.map((row) => toAttribute(row, object)), object };
};

export const toView = (
  row: ViewRow,
  resolved: Pick<View, "config" | "mine" | "type">,
  typeState: View["typeState"],
) => ({
  config: resolved.config,
  id: row.id,
  mine: resolved.mine,
  name: row.name,
  objectId: row.objectId,
  position: row.position,
  type: resolved.type,
  typeState,
});

/**
 * `connection: false` (members) nulls where it connects, keeping what it is and how it's doing.
 * The sample's connection is dataembed's, so it is null for everyone.
 */
export const toDataSource = async (
  row: DataSourceRow,
  counts: { objects: number },
  { connection }: { connection: boolean },
  bridge: SourceBridge | null,
) => ({
  accessMode: row.accessMode,
  bridge,
  checkedAt: row.checkedAt.toISOString(),
  connection: connection && row.sampleBuiltAt === null ? connectionOfStored(row.connection) : null,
  createdAt: row.createdAt.toISOString(),
  health: await sourceHealthOf(row, bridge),
  id: row.id,
  introspectedAt: row.introspectedAt?.toISOString() ?? null,
  name: row.name,
  objectCount: counts.objects,
  sample: row.sampleBuiltAt === null ? null : { builtAt: row.sampleBuiltAt.toISOString() },
  schemas: row.schemas,
  secretsSet: row.secrets !== null,
});
