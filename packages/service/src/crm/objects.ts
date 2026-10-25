/**
 * Object metadata: list, read (with attributes and views), create on the managed source,
 * update, delete and reorder. Creating runs DDL (a new table); deleting a managed object drops
 * its table, while deleting an imported one only stops exposing it.
 */
import type {
  CreateObjectInput,
  ObjectWithSchema,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { and, asc, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";

import { mapAttributeType, pgTypeInfo } from "../datasource/postgres/type-map";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { ensureWorkspace, findManagedSource } from "./bootstrap";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, notFound } from "./errors";
import { createManagedObject, dropManagedColumn, dropManagedTable } from "./managed-objects";
import { isColumnAttribute, loadObjectSchema, requireObjectRow } from "./metadata";
import { listViews } from "./views";

/** Every object of the workspace, in sidebar order (bootstrapping a brand-new workspace). */
export const listObjects = async (workspace: WorkspaceContext) => {
  assertScope(workspace, "schema:read");
  await ensureWorkspace(workspace.organizationId);
  const [rows, sources] = await Promise.all([
    db
      .select()
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt)),
    db
      .select({ accessMode: dataSource.accessMode, id: dataSource.id })
      .from(dataSource)
      .where(eq(dataSource.organizationId, workspace.organizationId)),
  ]);
  const accessModes = new Map(sources.map((source) => [source.id, source]));
  return {
    objects: rows.flatMap((row) => {
      const source = accessModes.get(row.dataSourceId);
      return source ? [toCrmObject(row, source)] : [];
    }),
  };
};

/** An object (by id or slug) with its attributes and views. */
export const getObject = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<ObjectWithSchema> => {
  assertScope(workspace, "schema:read");
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, ref);
  return {
    attributes: attributes.map(toAttribute),
    object: toCrmObject(object, source),
    views: await listViews(db, workspace.organizationId, object.id, attributes),
  };
};

/** Creates a custom object on the managed source: a table with id, timestamps and a Name. */
export const createObject = async (
  workspace: WorkspaceContext,
  input: CreateObjectInput,
): Promise<ObjectWithSchema> => {
  assertScope(workspace, "schema:write");
  await ensureWorkspace(workspace.organizationId);
  const source = await findManagedSource(db, workspace.organizationId);
  if (!source) {
    throw notFound("This workspace has no managed data source.");
  }
  const created = await db.transaction((tx) =>
    createManagedObject(tx, {
      attributes: [{ isLabel: true, label: "Name", slug: "name", type: "text" }],
      createdBy: workspace.userId,
      description: input.description ?? null,
      icon: input.icon,
      labelPlural: input.labelPlural,
      labelSingular: input.labelSingular,
      slug: input.slug,
      source,
    }),
  );
  return {
    attributes: created.attributes.map(toAttribute),
    object: toCrmObject(created.object, source),
    views: await listViews(db, workspace.organizationId, created.object.id, created.attributes),
  };
};

/** Validates a designated key: column attributes of the object, by column name. */
const keyAttributes = (attributes: readonly AttributeRow[], primaryKey: readonly string[]) => {
  if (new Set(primaryKey).size !== primaryKey.length) {
    throw badRequest("Each key column can appear once.");
  }
  return primaryKey.map((column) => {
    const row = attributes.find(
      (candidate) => isColumnAttribute(candidate) && candidate.columnName === column,
    );
    if (!row) {
      throw badRequest(`"${column}" is not a column of this object.`);
    }
    return row;
  });
};

export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  assertScope(workspace, "schema:write");
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, input.id);
  if (
    input.labelAttributeId &&
    !attributes.some((candidate) => candidate.id === input.labelAttributeId)
  ) {
    throw badRequest("The label must be one of this object's attributes.");
  }
  if (input.primaryKey && object.origin !== "introspected") {
    throw badRequest("Only imported tables and views can have their key changed.");
  }
  const key = input.primaryKey ? keyAttributes(attributes, input.primaryKey) : null;

  const updated = await db.transaction(async (tx) => {
    if (key) {
      const keyIds = key.map((row) => row.id);
      await tx
        .update(attribute)
        .set({ isPrimaryKey: inArray(attribute.id, keyIds) })
        .where(
          and(
            eq(attribute.organizationId, workspace.organizationId),
            eq(attribute.objectId, object.id),
          ),
        );
    }
    const [row] = await tx
      .update(crmObject)
      .set({
        description: input.description === undefined ? object.description : input.description,
        icon: input.icon ?? object.icon,
        labelAttributeId:
          input.labelAttributeId === undefined ? object.labelAttributeId : input.labelAttributeId,
        labelPlural: input.labelPlural ?? object.labelPlural,
        labelSingular: input.labelSingular ?? object.labelSingular,
        primaryKey: input.primaryKey ?? object.primaryKey,
      })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      )
      .returning();
    return row;
  });
  if (!updated) {
    throw notFound("No such object in this workspace.");
  }
  return { object: toCrmObject(updated, source) };
};

/** Reference attributes on other objects that point at `objectId`. */
const referencesTo = (executor: DbExecutor, organizationId: string, objectId: string) =>
  executor
    .select()
    .from(attribute)
    .where(
      and(
        eq(attribute.organizationId, organizationId),
        eq(attribute.type, "record_reference"),
        ne(attribute.objectId, objectId),
        sql`${attribute.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    );

/** The type a connected column falls back to once its reference target is gone. */
const plainTypeOf = (row: AttributeRow) =>
  row.pgType && row.columnName
    ? mapAttributeType({
        isArray: row.isArray,
        kind: pgTypeInfo(row.pgType).kind,
        name: row.columnName,
        udt: row.pgType,
      })
    : "text";

/**
 * Deletes an object. A managed object's table is dropped, and so are managed reference columns
 * pointing at it; references on connected tables fall back to their plain type (the column is
 * the customer's). Views, overlay values and the timeline go with the object.
 */
export const deleteObject = async (workspace: WorkspaceContext, id: string) => {
  assertScope(workspace, "schema:write");
  const object = await requireObjectRow(db, workspace.organizationId, id);
  const references = await referencesTo(db, workspace.organizationId, object.id);
  const referencingObjects = new Map(
    (references.length === 0
      ? []
      : await db
          .select()
          .from(crmObject)
          .where(
            and(
              eq(crmObject.organizationId, workspace.organizationId),
              inArray(
                crmObject.id,
                references.map((row) => row.objectId),
              ),
            ),
          )
    ).map((row) => [row.id, row]),
  );
  const managedReferences = references.filter(
    (row) => referencingObjects.get(row.objectId)?.origin === "managed",
  );
  for (const row of managedReferences) {
    const owner = referencingObjects.get(row.objectId);
    if (owner && row.columnName) {
      await dropManagedColumn(owner, row.columnName);
    }
  }
  if (object.origin === "managed") {
    await dropManagedTable(object);
  }
  await db.transaction(async (tx) => {
    const dropped = new Set(managedReferences.map((row) => row.id));
    if (dropped.size > 0) {
      await tx.delete(attribute).where(inArray(attribute.id, [...dropped]));
    }
    for (const row of references.filter((candidate) => !dropped.has(candidate.id))) {
      await tx
        .update(attribute)
        .set({ config: {}, type: plainTypeOf(row) })
        .where(eq(attribute.id, row.id));
    }
    await tx
      .delete(crmObject)
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      );
  });
  return { deleted: true };
};

/** Sets sidebar order: `ids[i]` gets position `i`. Every id must be an object of the workspace. */
export const reorderObjects = async (workspace: WorkspaceContext, ids: readonly string[]) => {
  assertScope(workspace, "schema:write");
  const known = await db
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(
      and(eq(crmObject.organizationId, workspace.organizationId), inArray(crmObject.id, [...ids])),
    );
  if (known.length !== ids.length) {
    throw badRequest("Some of those objects are not in this workspace.");
  }
  await db.transaction(async (tx) => {
    for (const [position, objectId] of ids.entries()) {
      await tx.update(crmObject).set({ position }).where(eq(crmObject.id, objectId));
    }
  });
  return { ok: true };
};
