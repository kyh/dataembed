import type { RefAttribute } from "@repo/contract/field/field-ref";
import { findRef } from "@repo/contract/field/field-ref";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { isUuid, listSome } from "@repo/contract/text";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray } from "@repo/db";
import { attribute, dataSources, objects } from "@repo/db/drizzle-schema";
import type { DbExecutor } from "@repo/db/drizzle-client";

import { bindColumn } from "../postgres/type-map";
import type { AttributeRow } from "../field/field-dto";
import type { DataSourceRow } from "../data-source/data-source-dto";
import type { ObjectRow } from "./object-dto";
import { badRequest, notFound } from "../errors";

const NAMES_LISTED = 40;

/** The names a refusal offers instead: capped, so a 300-column table doesn't flood an agent. */
export const nameList = (names: readonly string[]) =>
  names.length === 0 ? "none" : listSome(names, NAMES_LISTED);

const objectNamed = (workspaceId: string, ref: string) => {
  const name = ref.trim();

  return and(
    eq(objects.workspaceId, workspaceId),
    isUuid(name) ? eq(objects.id, name) : eq(objects.slug, name.toLowerCase()),
  );
};

/** Why `ref` names no object, with the slugs it could have named. */
export const noObjectNamed = (ref: string, slugs: readonly string[]) =>
  `No object "${ref}" in this workspace. Its objects' slugs: ${nameList(slugs.toSorted())}.`;

const noSuchObject = async (executor: DbExecutor, workspaceId: string, ref: string) => {
  const rows = await executor
    .select({ slug: objects.slug })
    .from(objects)
    .where(eq(objects.workspaceId, workspaceId));

  return notFound(
    noObjectNamed(
      ref,
      rows.map((object) => object.slug),
    ),
  );
};

export const requireObjectRow = async (executor: DbExecutor, workspaceId: string, ref: string) => {
  const [row] = await executor.select().from(objects).where(objectNamed(workspaceId, ref)).limit(1);

  if (!row) {
    throw await noSuchObject(executor, workspaceId, ref);
  }

  return row;
};

export const loadAttributeRowsByObject = async (
  executor: DbExecutor,
  workspaceId: string,
  objectIds: readonly string[],
) => {
  const byObject = new Map<string, AttributeRow[]>(objectIds.map((id) => [id, []]));

  if (objectIds.length === 0) {
    return byObject;
  }

  const rows = await executor
    .select()
    .from(attribute)
    .where(and(eq(attribute.workspaceId, workspaceId), inArray(attribute.objectId, objectIds)))
    .orderBy(asc(attribute.position), asc(attribute.createdAt));

  for (const row of rows) {
    byObject.get(row.objectId)?.push(row);
  }

  return byObject;
};

export const loadAttributeRows = async (
  executor: DbExecutor,
  workspaceId: string,
  objectId: string,
) => {
  const byObject = await loadAttributeRowsByObject(executor, workspaceId, [objectId]);

  return byObject.get(objectId) ?? [];
};

export const requireDataSourceRef = async (
  executor: DbExecutor,
  workspaceId: string,
  ref: string,
) => {
  const name = ref.trim();

  const found =
    (isUuid(name)
      ? await executor.query.dataSources.findFirst({ where: { id: name, workspaceId } })
      : undefined) ??
    (await executor.query.dataSources.findFirst({
      where: { nameKey: nameKey(name), workspaceId },
    }));

  if (!found) {
    throw notFound(`No data source "${name}" in this workspace.`);
  }

  return found;
};

/** Matched as the contract's `findRef` matches: by id, then slug. */
export interface NamedAttribute extends RefAttribute {
  hidden: boolean;
}

export const slugList = (attributes: readonly Pick<NamedAttribute, "slug">[]) =>
  nameList(attributes.map((row) => row.slug));

export const noSuchAttribute = (
  objectLabel: string,
  attributes: readonly NamedAttribute[],
  ref: string,
) =>
  `${objectLabel} has no field "${ref.trim()}". Its fields: ${slugList(
    attributes.filter((row) => !row.hidden),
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
export const loadObjectSchema = async (executor: DbExecutor, workspaceId: string, ref: string) => {
  const named = objectNamed(workspaceId, ref);

  const [[found], attributes] = await Promise.all([
    executor
      .select({ dataSource: dataSources, object: objects })
      .from(objects)
      .innerJoin(
        dataSources,
        and(
          eq(dataSources.workspaceId, objects.workspaceId),
          eq(dataSources.id, objects.dataSourceId),
        ),
      )
      .where(named)
      .limit(1),
    executor
      .select()
      .from(attribute)
      .where(
        and(
          eq(attribute.workspaceId, workspaceId),
          inArray(
            attribute.objectId,
            executor.select({ id: objects.id }).from(objects).where(named),
          ),
        ),
      )
      .orderBy(asc(attribute.position), asc(attribute.createdAt)),
  ]);

  if (!found) {
    throw await noSuchObject(executor, workspaceId, ref);
  }

  return { attributes, dataSource: found.dataSource, object: found.object };
};

/** In the order of `objectIds`; an object deleted meanwhile is left out. */
export const loadObjectSchemas = async (
  executor: DbExecutor,
  workspaceId: string,
  objectIds: readonly string[],
) => {
  if (objectIds.length === 0) {
    return [];
  }

  const [found, attributesOf] = await Promise.all([
    executor
      .select({ dataSource: dataSources, object: objects })
      .from(objects)
      .innerJoin(
        dataSources,
        and(
          eq(dataSources.workspaceId, objects.workspaceId),
          eq(dataSources.id, objects.dataSourceId),
        ),
      )
      .where(and(eq(objects.workspaceId, workspaceId), inArray(objects.id, objectIds))),
    loadAttributeRowsByObject(executor, workspaceId, objectIds),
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
  object: Pick<ObjectRow, "keyColumns" | "sourceSchema" | "sourceTable">,
  attributes: readonly AttributeRow[],
) => ({
  columns: attributes.flatMap((row) =>
    hasLiveColumn(row)
      ? [bindColumn({ isArray: row.isArray, name: row.columnName, sourceType: row.sourceType })]
      : [],
  ),
  keyColumns: toKeyColumns(object.keyColumns ?? []),
  schema: object.sourceSchema,
  table: object.sourceTable,
});
