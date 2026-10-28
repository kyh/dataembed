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
import { badRequest, notFound } from "./errors";

const uuidSchema = z.uuid();

const isUuid = (text: string) => uuidSchema.safeParse(text).success;

/** An attribute stored in a real column that still exists in the source table. */
export type ColumnAttributeRow = AttributeRow & { columnName: string; pgType: string };

export const isColumnAttribute = (row: AttributeRow): row is ColumnAttributeRow =>
  row.storage === "column" && row.columnName !== null && row.pgType !== null && row.drift === "ok";

/** An object by id or slug (slugs are lowercase: any case finds one), in this workspace. */
const findObjectRow = async (executor: DbExecutor, organizationId: string, ref: string) => {
  const name = ref.trim();
  const byId = isUuid(name);
  const [row] = await executor
    .select()
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, organizationId),
        byId ? eq(crmObject.id, name) : eq(crmObject.slug, name.toLowerCase()),
      ),
    )
    .limit(1);
  return row ?? null;
};

/** At most this many slugs are named when an object reference matches none. */
const SLUGS_LISTED = 30;

/** An object by id or slug; NOT_FOUND naming the workspace's object slugs otherwise. */
export const requireObjectRow = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
) => {
  const row = await findObjectRow(executor, organizationId, ref);
  if (!row) {
    const slugs = await executor
      .select({ slug: crmObject.slug })
      .from(crmObject)
      .where(eq(crmObject.organizationId, organizationId))
      .orderBy(asc(crmObject.slug));
    const listed = slugs.slice(0, SLUGS_LISTED).map((object) => object.slug);
    const more = slugs.length - listed.length;
    throw notFound(
      `No object "${ref}" in this workspace. Its objects' slugs: ${listed.join(", ")}${more > 0 ? `, and ${more} more` : ""}.`,
    );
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

/**
 * A data source of the workspace by id or name (names are unique per workspace; any case finds
 * one when only one has it). NOT_FOUND otherwise.
 */
export const requireDataSourceRef = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
): Promise<DataSourceRow> => {
  const name = ref.trim();
  if (isUuid(name)) {
    const byId = await executor.query.dataSource.findFirst({ where: { id: name, organizationId } });
    if (byId) {
      return byId;
    }
  }
  const rows = await executor.query.dataSource.findMany({ where: { organizationId } });
  const exact = rows.find((row) => row.name === name);
  const folded = rows.filter((row) => row.name.toLowerCase() === name.toLowerCase());
  const [only] = folded;
  const found = exact ?? (folded.length === 1 ? only : undefined);
  if (!found) {
    throw notFound(`No data source "${name}" in this workspace.`);
  }
  return found;
};

/** What attribute references are resolved against. */
export interface NamedAttribute {
  id: string;
  isHidden: boolean;
  label: string;
  slug: string;
}

/** How many attribute slugs an "unknown attribute" error lists. */
const LISTED_SLUGS = 40;

const slugList = (attributes: readonly NamedAttribute[]) => {
  const slugs = attributes.filter((row) => !row.isHidden).map((row) => row.slug);
  const listed = slugs.slice(0, LISTED_SLUGS).join(", ");
  return slugs.length > LISTED_SLUGS ? `${listed}, … (${slugs.length} in all)` : listed;
};

/**
 * The attribute a reference names among an object's attributes: by id, by slug (any case), or by
 * label (any case) when exactly one attribute has it. BAD_REQUEST listing the object's slugs for
 * a reference that names none, or several.
 */
export const resolveAttribute = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  ref: string,
): TAttribute => {
  const name = ref.trim();
  const folded = name.toLowerCase();
  const found =
    attributes.find((row) => row.id === name) ?? attributes.find((row) => row.slug === folded);
  if (found) {
    return found;
  }
  const labelled = attributes.filter((row) => row.label.trim().toLowerCase() === folded);
  const [only] = labelled;
  if (only && labelled.length === 1) {
    return only;
  }
  if (labelled.length > 1) {
    throw badRequest(
      `"${name}" is the label of several attributes of ${objectLabel} (${labelled.map((row) => row.slug).join(", ")}). Name one by its slug.`,
    );
  }
  throw badRequest(
    `${objectLabel} has no attribute "${name}". Its attributes: ${slugList(attributes)}.`,
  );
};

/** Resolves references one at a time, refusing a second reference to an attribute. */
const onceEach = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
) => {
  const seen = new Set<string>();
  return (ref: string) => {
    const found = resolveAttribute(objectLabel, attributes, ref);
    if (seen.has(found.id)) {
      throw badRequest(`${found.label} is given more than once.`);
    }
    seen.add(found.id);
    return found;
  };
};

/**
 * Several references, resolved in order (see `resolveAttribute`). BAD_REQUEST when two of them
 * name one attribute (its id and its slug, say).
 */
export const resolveAttributes = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  refs: readonly string[],
): TAttribute[] => refs.map(onceEach(objectLabel, attributes));

/** Values keyed by attribute references, as attribute–value pairs (see `resolveAttributes`). */
export const resolveKeyedAttributes = <TAttribute extends NamedAttribute, TValue>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  values: Readonly<Record<string, TValue>>,
): { attribute: TAttribute; value: TValue }[] => {
  const resolve = onceEach(objectLabel, attributes);
  return Object.entries(values).map(([ref, value]) => ({ attribute: resolve(ref), value }));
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
