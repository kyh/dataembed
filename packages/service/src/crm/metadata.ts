import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import { isUuid } from "@repo/contract/crm/ref-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { listSome } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray } from "@repo/db";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import { postgresTypeMap } from "../datasource/type-map";
import type { ObjectBinding } from "../datasource/source";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { badRequest, notFound } from "./errors";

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

const SLUGS_LISTED = 30;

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

export interface NamedAttribute {
  id: string;
  isHidden: boolean;
  label: string;
  slug: string;
}

const NAMES_LISTED = 40;

/** The names a refusal offers instead: capped, so a 300-column table doesn't flood an agent. */
export const nameList = (names: readonly string[]) =>
  names.length === 0 ? "none" : listSome(names, NAMES_LISTED);

export const slugList = (attributes: readonly Pick<NamedAttribute, "slug">[]) =>
  nameList(attributes.map((row) => row.slug));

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

export const noSuchAttribute = (
  objectLabel: string,
  attributes: readonly NamedAttribute[],
  ref: string,
) =>
  `${objectLabel} has no attribute "${ref.trim()}". Its attributes: ${slugList(
    attributes.filter((row) => !row.isHidden),
  )}.`;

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

export const resolveAttributes = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  refs: readonly string[],
): TAttribute[] => refs.map(onceEach(objectLabel, attributes));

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

/** A plugin context keeps its own memo of them (`plugin-apis.ts`). */
export type LoadObjectRows = (ref: string) => Promise<ObjectSchemaRows>;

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

export const loadObjectSchema = async (executor: DbExecutor, organizationId: string, ref: string) =>
  loadSchemaOf(executor, await requireObjectRow(executor, organizationId, ref));

export const sameColumns = (key: readonly string[] | null, columns: readonly string[]) =>
  key !== null &&
  key.length === columns.length &&
  key.every((column, index) => column === columns[index]);

export const bindingOf = (
  object: Pick<ObjectRow, "primaryKey" | "sourceSchema" | "sourceTable">,
  attributes: readonly AttributeRow[],
): ObjectBinding => ({
  columns: attributes.filter(hasLiveColumn).map((row) =>
    postgresTypeMap.bindColumn({
      isArray: row.isArray,
      name: row.columnName,
      sourceType: row.sourceType,
    }),
  ),
  primaryKey: toKeyColumns(object.primaryKey ?? []),
  schema: object.sourceSchema,
  table: object.sourceTable,
});
