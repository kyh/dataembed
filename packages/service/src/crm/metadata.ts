/**
 * Workspace-scoped metadata lookups shared by the CRM services, and the bridge from metadata to
 * the data-source layer: `bindingOf` turns an object's column attributes into the
 * `ObjectBinding` the adapter checks every identifier against.
 */
import { and, asc, eq } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { z } from "zod";

import type { ObjectBinding } from "../datasource/adapter";
import { bindColumn } from "../datasource/postgres/type-map";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { notFound } from "./errors";

const uuidSchema = z.uuid();

const isUuid = (text: string) => uuidSchema.safeParse(text).success;

/** An attribute stored in a real column that still exists in the source table. */
export type ColumnAttributeRow = AttributeRow & { columnName: string; pgType: string };

export const isColumnAttribute = (row: AttributeRow): row is ColumnAttributeRow =>
  row.storage === "column" && row.columnName !== null && row.pgType !== null && row.drift === "ok";

/** An object by id or slug, in this workspace. */
const findObjectRow = async (executor: DbExecutor, organizationId: string, ref: string) => {
  const byId = isUuid(ref);
  const [row] = await executor
    .select()
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, organizationId),
        byId ? eq(crmObject.id, ref) : eq(crmObject.slug, ref),
      ),
    )
    .limit(1);
  return row ?? null;
};

export const requireObjectRow = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
) => {
  const row = await findObjectRow(executor, organizationId, ref);
  if (!row) {
    throw notFound(`No object "${ref}" in this workspace.`);
  }
  return row;
};

/** An object's attributes in display order. */
export const loadAttributeRows = (executor: DbExecutor, organizationId: string, objectId: string) =>
  executor
    .select()
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.objectId, objectId)))
    .orderBy(asc(attribute.position), asc(attribute.createdAt));

export const requireDataSourceRow = async (
  executor: DbExecutor,
  organizationId: string,
  id: string,
): Promise<DataSourceRow> => {
  const row = await executor.query.dataSource.findFirst({ where: { id, organizationId } });
  if (!row) {
    throw notFound("No such data source in this workspace.");
  }
  return row;
};

export interface ObjectSchemaRows {
  attributes: AttributeRow[];
  dataSource: DataSourceRow;
  object: ObjectRow;
}

/** An object (by id or slug) with its attributes and data source; NOT_FOUND otherwise. */
export const loadObjectSchema = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
): Promise<ObjectSchemaRows> => {
  const object = await requireObjectRow(executor, organizationId, ref);
  const [attributes, dataSource] = await Promise.all([
    loadAttributeRows(executor, organizationId, object.id),
    requireDataSourceRow(executor, organizationId, object.dataSourceId),
  ]);
  return { attributes, dataSource, object };
};

/**
 * The adapter binding for an object: its table, key and every live column attribute (the
 * stored canonical `pgType` rebuilds each column's kind and cast).
 */
export const bindingOf = (
  object: Pick<ObjectRow, "primaryKey" | "sourceSchema" | "sourceTable">,
  attributes: readonly AttributeRow[],
): ObjectBinding => ({
  columns: attributes
    .filter(isColumnAttribute)
    .map((row) => bindColumn({ isArray: row.isArray, name: row.columnName, pgType: row.pgType })),
  primaryKey: object.primaryKey,
  schema: object.sourceSchema,
  table: object.sourceTable,
});
