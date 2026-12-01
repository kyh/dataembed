import type { RefField } from "@repo/contract/field/field-ref";
import { findRef } from "@repo/contract/field/field-ref";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { isUuid, listSome } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { dataSources, fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { badRequest, notFound } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { bindColumn } from "../postgres/type-map.ts";
import type { ObjectRow } from "./object-dto.ts";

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

export const loadFieldRowsByObject = async (
  executor: DbExecutor,
  workspaceId: string,
  objectIds: readonly string[],
) => {
  const byObject = new Map<string, FieldRow[]>(objectIds.map((id) => [id, []]));

  if (objectIds.length === 0) {
    return byObject;
  }

  const rows = await executor
    .select()
    .from(fieldTable)
    .where(and(eq(fieldTable.workspaceId, workspaceId), inArray(fieldTable.objectId, objectIds)))
    .orderBy(asc(fieldTable.position), asc(fieldTable.createdAt));

  for (const row of rows) {
    byObject.get(row.objectId)?.push(row);
  }

  return byObject;
};

export const loadFieldRows = async (
  executor: DbExecutor,
  workspaceId: string,
  objectId: string,
) => {
  const byObject = await loadFieldRowsByObject(executor, workspaceId, [objectId]);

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
export interface NamedField extends RefField {
  hidden: boolean;
}

export const slugList = (fields: readonly Pick<NamedField, "slug">[]) =>
  nameList(fields.map((row) => row.slug));

export const noSuchField = (objectLabel: string, fields: readonly NamedField[], ref: string) =>
  `${objectLabel} has no field "${ref.trim()}". Its fields: ${slugList(
    fields.filter((row) => !row.hidden),
  )}.`;

export const resolveField = <TField extends NamedField>(
  objectLabel: string,
  fields: readonly TField[],
  ref: string,
) => {
  const found = findRef(fields, ref);

  if (found === null) {
    throw badRequest(noSuchField(objectLabel, fields, ref));
  }

  return found;
};

const onceEach = <TField extends NamedField>(objectLabel: string, fields: readonly TField[]) => {
  const seen = new Set<string>();

  return (ref: string) => {
    const found = resolveField(objectLabel, fields, ref);

    if (seen.has(found.id)) {
      throw badRequest(`${found.label} is given more than once.`);
    }

    seen.add(found.id);

    return found;
  };
};

export const resolveFields = <TField extends NamedField>(
  objectLabel: string,
  fields: readonly TField[],
  refs: readonly string[],
) => refs.map(onceEach(objectLabel, fields));

export const resolveKeyedFields = <TField extends NamedField, TValue>(
  objectLabel: string,
  fields: readonly TField[],
  values: Readonly<Record<string, TValue>>,
) => {
  const resolve = onceEach(objectLabel, fields);

  return Object.entries(values).map(([ref, value]) => ({ field: resolve(ref), value }));
};

export interface ObjectSchemaRows {
  fields: FieldRow[];
  dataSource: DataSourceRow;
  object: ObjectRow;
}

/** One round trip: the object with its source, beside its fields found by the same name. */
export const loadObjectSchema = async (executor: DbExecutor, workspaceId: string, ref: string) => {
  const named = objectNamed(workspaceId, ref);

  const [[found], fields] = await Promise.all([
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
      .from(fieldTable)
      .where(
        and(
          eq(fieldTable.workspaceId, workspaceId),
          inArray(
            fieldTable.objectId,
            executor.select({ id: objects.id }).from(objects).where(named),
          ),
        ),
      )
      .orderBy(asc(fieldTable.position), asc(fieldTable.createdAt)),
  ]);

  if (!found) {
    throw await noSuchObject(executor, workspaceId, ref);
  }

  return { fields, dataSource: found.dataSource, object: found.object };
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

  const [found, fieldsOf] = await Promise.all([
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
    loadFieldRowsByObject(executor, workspaceId, objectIds),
  ]);

  const byId = new Map(found.map((row) => [row.object.id, row]));

  return objectIds.flatMap((id) => {
    const row = byId.get(id);

    return row
      ? [{ fields: fieldsOf.get(id) ?? [], dataSource: row.dataSource, object: row.object }]
      : [];
  });
};

export const sameColumns = (key: readonly string[] | null, columns: readonly string[]) =>
  key !== null &&
  key.length === columns.length &&
  key.every((column, index) => column === columns[index]);

export const bindingOf = (
  object: Pick<ObjectRow, "keyColumns" | "sourceSchema" | "sourceTable">,
  fields: readonly FieldRow[],
) => ({
  columns: fields.flatMap((row) =>
    hasLiveColumn(row)
      ? [bindColumn({ isArray: row.isArray, name: row.sourceColumn, sourceType: row.sourceType })]
      : [],
  ),
  keyColumns: toKeyColumns(object.keyColumns ?? []),
  schema: object.sourceSchema,
  table: object.sourceTable,
});
