import type { RefAttribute } from "@repo/contract/crm/attribute-ref";
import { findRef } from "@repo/contract/crm/attribute-ref";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import { isUuid } from "@repo/contract/crm/ref-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { listSome } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray } from "@repo/db";
import { attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";

import { bindColumn } from "../datasource/type-map";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { badRequest, notFound } from "./errors";

const NAMES_LISTED = 40;

/** The names a refusal offers instead: capped, so a 300-column table doesn't flood an agent. */
export const nameList = (names: readonly string[]) =>
  names.length === 0 ? "none" : listSome(names, NAMES_LISTED);

const objectNamed = (organizationId: string, ref: string) => {
  const name = ref.trim();

  return and(
    eq(crmObject.organizationId, organizationId),
    isUuid(name) ? eq(crmObject.id, name) : eq(crmObject.slug, name.toLowerCase()),
  );
};

/** Why `ref` names no object, with the slugs it could have named. */
export const noObjectNamed = (ref: string, slugs: readonly string[]) =>
  `No object "${ref}" in this workspace. Its objects' slugs: ${nameList(slugs.toSorted())}.`;

const noSuchObject = async (executor: DbExecutor, organizationId: string, ref: string) => {
  const rows = await executor
    .select({ slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, organizationId));

  return notFound(
    noObjectNamed(
      ref,
      rows.map((object) => object.slug),
    ),
  );
};

export const requireObjectRow = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
) => {
  const [row] = await executor
    .select()
    .from(crmObject)
    .where(objectNamed(organizationId, ref))
    .limit(1);

  if (!row) {
    throw await noSuchObject(executor, organizationId, ref);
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

export const requireDataSourceRef = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
) => {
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

/** Matched as the contract's `findRef` matches: by id, then slug. */
export interface NamedAttribute extends RefAttribute {
  isHidden: boolean;
}

export const slugList = (attributes: readonly Pick<NamedAttribute, "slug">[]) =>
  nameList(attributes.map((row) => row.slug));

export const noSuchAttribute = (
  objectLabel: string,
  attributes: readonly NamedAttribute[],
  ref: string,
) =>
  `${objectLabel} has no field "${ref.trim()}". Its fields: ${slugList(
    attributes.filter((row) => !row.isHidden),
  )}.`;

export const resolveAttribute = <TAttribute extends NamedAttribute>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  ref: string,
) => {
  const found = findRef(attributes, ref);

  if (found === null) {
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
) => refs.map(onceEach(objectLabel, attributes));

export const resolveKeyedAttributes = <TAttribute extends NamedAttribute, TValue>(
  objectLabel: string,
  attributes: readonly TAttribute[],
  values: Readonly<Record<string, TValue>>,
) => {
  const resolve = onceEach(objectLabel, attributes);

  return Object.entries(values).map(([ref, value]) => ({ attribute: resolve(ref), value }));
};

export interface ObjectSchemaRows {
  attributes: AttributeRow[];
  dataSource: DataSourceRow;
  object: ObjectRow;
}

/** One round trip: the object with its source, beside its fields found by the same name. */
export const loadObjectSchema = async (
  executor: DbExecutor,
  organizationId: string,
  ref: string,
) => {
  const named = objectNamed(organizationId, ref);

  const [[found], attributes] = await Promise.all([
    executor
      .select({ dataSource, object: crmObject })
      .from(crmObject)
      .innerJoin(
        dataSource,
        and(
          eq(dataSource.organizationId, crmObject.organizationId),
          eq(dataSource.id, crmObject.dataSourceId),
        ),
      )
      .where(named)
      .limit(1),
    executor
      .select()
      .from(attribute)
      .where(
        and(
          eq(attribute.organizationId, organizationId),
          inArray(
            attribute.objectId,
            executor.select({ id: crmObject.id }).from(crmObject).where(named),
          ),
        ),
      )
      .orderBy(asc(attribute.position), asc(attribute.createdAt)),
  ]);

  if (!found) {
    throw await noSuchObject(executor, organizationId, ref);
  }

  return { attributes, dataSource: found.dataSource, object: found.object };
};

/** In the order of `objectIds`; an object deleted meanwhile is left out. */
export const loadObjectSchemas = async (
  executor: DbExecutor,
  organizationId: string,
  objectIds: readonly string[],
) => {
  if (objectIds.length === 0) {
    return [];
  }

  const [found, attributesOf] = await Promise.all([
    executor
      .select({ dataSource, object: crmObject })
      .from(crmObject)
      .innerJoin(
        dataSource,
        and(
          eq(dataSource.organizationId, crmObject.organizationId),
          eq(dataSource.id, crmObject.dataSourceId),
        ),
      )
      .where(and(eq(crmObject.organizationId, organizationId), inArray(crmObject.id, objectIds))),
    loadAttributeRowsByObject(executor, organizationId, objectIds),
  ]);

  const byId = new Map(found.map((row) => [row.object.id, row]));

  return objectIds.flatMap((id) => {
    const row = byId.get(id);

    return row
      ? [{ attributes: attributesOf.get(id) ?? [], dataSource: row.dataSource, object: row.object }]
      : [];
  });
};

export const sameColumns = (key: readonly string[] | null, columns: readonly string[]) =>
  key !== null &&
  key.length === columns.length &&
  key.every((column, index) => column === columns[index]);

export const bindingOf = (
  object: Pick<ObjectRow, "primaryKey" | "sourceSchema" | "sourceTable">,
  attributes: readonly AttributeRow[],
) => ({
  columns: attributes.flatMap((row) =>
    hasLiveColumn(row)
      ? [bindColumn({ isArray: row.isArray, name: row.columnName, sourceType: row.sourceType })]
      : [],
  ),
  primaryKey: toKeyColumns(object.primaryKey ?? []),
  schema: object.sourceSchema,
  table: object.sourceTable,
});
