import type { TableConstraint } from "@repo/contract/object/structure-schema";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";

import { assertTablePresent } from "../data-source/drift.ts";
import { openSource } from "../data-source/source-handle.ts";
import { tableChanged } from "../errors.ts";
import type { SourceConstraint } from "../postgres/source.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { tableGoneMessage } from "./capabilities.ts";
import { loadObjectSchema, loadObjectSchemas } from "./metadata.ts";
import { toCallerObjectSchema } from "./object-dto.ts";

const tableKey = (schema: string, table: string) => JSON.stringify([schema, table]);

const withTargetObject = (constraint: SourceConstraint, slugs: ReadonlyMap<string, string>) => {
  if (constraint.type !== "foreign_key") {
    return constraint satisfies TableConstraint;
  }

  const { references } = constraint;

  return {
    ...constraint,
    references: {
      ...references,
      object: slugs.get(tableKey(references.schema, references.table)) ?? null,
    },
  } satisfies TableConstraint;
};

/** Read-only, whatever the source's access: a table gone since the last sync is refused as changed. */
export const getObjectStructure = async (workspace: WorkspaceContext, ref: string) => {
  const { dataSource: source, object } = await loadObjectSchema(db, workspace.workspaceId, ref);

  assertTablePresent({ object });
  const handle = await openSource(source);
  const structure = await handle.reader.structure(object.sourceSchema, object.sourceTable);

  if (structure === null) {
    throw tableChanged(tableGoneMessage(object));
  }

  const siblings = await db
    .select({ schema: objects.sourceSchema, slug: objects.slug, table: objects.sourceTable })
    .from(objects)
    .where(
      and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.dataSourceId, source.id)),
    );

  const slugs = new Map(siblings.map((row) => [tableKey(row.schema, row.table), row.slug]));

  return {
    ...structure,
    constraints: structure.constraints.map((constraint) => withTargetObject(constraint, slugs)),
  };
};

export const getObjectDiagram = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select({ id: objects.id })
    .from(objects)
    .where(eq(objects.workspaceId, workspace.workspaceId))
    .orderBy(asc(objects.position), asc(objects.createdAt));

  const schemas = await loadObjectSchemas(
    db,
    workspace.workspaceId,
    rows.map((row) => row.id),
  );

  return { objects: schemas.map((schema) => toCallerObjectSchema(workspace, schema)) };
};
