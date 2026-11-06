/**
 * Workspace-scoped metadata lookups shared by the CRM services, and the bridge from metadata to
 * the data-source layer: `bindingOf` turns an object's column attributes into the
 * `ObjectBinding` a source reader and writer check every identifier against.
 */
import { isColumnAttribute } from "@repo/contract/crm/attribute-schema";
import { isUuid } from "@repo/contract/crm/ref-schema";
import { listSome } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import type { ObjectBinding } from "../datasource/source";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { badRequest, notFound } from "./errors";
import { typeMapOf } from "./sources";

/** An attribute stored in a real column that still exists in the source table. */
export type ColumnAttributeRow = AttributeRow & { columnName: string; sourceType: string };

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
    throw notFound(
      `No object "${ref}" in this workspace. Its objects' slugs: ${listSome(
        slugs.map((object) => object.slug),
        SLUGS_LISTED,
      )}.`,
    );
  }
  return row;
};

/** Objects' attributes, each object's in display order, by object id (every id has an entry). */
export const loadAttributeRowsByObject = async (
  executor: DbExecutor,
  organizationId: string,
  objectIds: readonly string[],
) => {
  const byObject = new Map<string, AttributeRow[]>(objectIds.map((id) => [id, []]));
  if (objectIds.length === 0) {
    return byObject;
  }
  const rows = await executor
    .select()
    .from(attribute)
    .where(
      and(eq(attribute.organizationId, organizationId), inArray(attribute.objectId, objectIds)),
    )
    .orderBy(asc(attribute.position), asc(attribute.createdAt));
  for (const row of rows) {
    byObject.get(row.objectId)?.push(row);
  }
  return byObject;
};

/** An object's attributes in display order. */
export const loadAttributeRows = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
) => {
  const byObject = await loadAttributeRowsByObject(executor, organizationId, [objectId]);
  return byObject.get(objectId) ?? [];
};

const requireDataSourceRow = async (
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
 * A data source of the workspace by id or by name as names compare (`nameKey`: case, width and
 * characters nobody sees aside; names are unique by it, `names.ts`). NOT_FOUND otherwise.
 */
export const requireDataSourceRef = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
): Promise<DataSourceRow> => {
  const name = ref.trim();
  const found =
    (isUuid(name)
      ? await executor.query.dataSource.findFirst({ where: { id: name, organizationId } })
      : undefined) ??
    (await executor.query.dataSource.findFirst({
      where: { nameKey: nameKey(name), organizationId },
    }));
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

const slugList = (attributes: readonly NamedAttribute[]) =>
  listSome(
    attributes.filter((row) => !row.isHidden).map((row) => row.slug),
    LISTED_SLUGS,
  );

/**
 * The attribute a reference names among an object's attributes: by id, by slug (any case), or by
 * label as names compare (`nameKey`: case, width and characters nobody sees aside; an object's
 * labels are unique by it, `names.ts`). Undefined when it names none.
 */
export const findAttribute = <TAttribute extends NamedAttribute>(
  attributes: readonly TAttribute[],
  ref: string,
): TAttribute | undefined => {
  const name = ref.trim();
  const key = nameKey(name);
  return (
    attributes.find((row) => row.id === name) ??
    attributes.find((row) => row.slug === name.toLowerCase()) ??
    attributes.find((row) => nameKey(row.label) === key)
  );
};

/** The refusal of a reference that names none of an object's attributes, listing their slugs. */
export const noSuchAttribute = (
  objectLabel: string,
  attributes: readonly NamedAttribute[],
  ref: string,
) => `${objectLabel} has no attribute "${ref.trim()}". Its attributes: ${slugList(attributes)}.`;

/** The attribute a reference names (`findAttribute`); BAD_REQUEST listing the slugs otherwise. */
export const resolveAttribute = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  ref: string,
): TAttribute => {
  const found = findAttribute(attributes, ref);
  if (!found) {
    throw badRequest(noSuchAttribute(objectLabel, attributes, ref));
  }
  return found;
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

/**
 * How a record call loads its object's rows (by id or slug): `loadObjectSchema`, unless the
 * caller keeps its own memo of them (a plugin context: see `plugin-apis.ts`).
 */
export type LoadObjectRows = (ref: string) => Promise<ObjectSchemaRows>;

/** An object with its attributes and data source. */
export const loadSchemaOf = async (
  executor: DbExecutor,
  object: ObjectRow,
): Promise<ObjectSchemaRows> => {
  const [attributes, dataSource] = await Promise.all([
    loadAttributeRows(executor, object.organizationId, object.id),
    requireDataSourceRow(executor, object.organizationId, object.dataSourceId),
  ]);
  return { attributes, dataSource, object };
};

/** An object (by id or slug) with its attributes and data source; NOT_FOUND otherwise. */
export const loadObjectSchema = async (executor: DbExecutor, organizationId: string, ref: string) =>
  loadSchemaOf(executor, await requireObjectRow(executor, organizationId, ref));

/** Whether `key` is exactly `columns`, in order (a null key is no columns' key). */
export const sameColumns = (key: readonly string[] | null, columns: readonly string[]) =>
  key !== null &&
  key.length === columns.length &&
  key.every((column, index) => column === columns[index]);

/**
 * The binding of an object on its source: its table, key and every live column attribute (its
 * source's type map rebuilds each column's kind from the stored `sourceType`).
 */
export const bindingOf = (
  source: Pick<DataSourceRow, "kind">,
  object: Pick<ObjectRow, "primaryKey" | "sourceSchema" | "sourceTable">,
  attributes: readonly AttributeRow[],
): ObjectBinding => {
  const { bindColumn } = typeMapOf(source);
  return {
    columns: attributes
      .filter(isColumnAttribute)
      .map((row) =>
        bindColumn({ isArray: row.isArray, name: row.columnName, sourceType: row.sourceType }),
      ),
    primaryKey: object.primaryKey,
    schema: object.sourceSchema,
    table: object.sourceTable,
  };
};
