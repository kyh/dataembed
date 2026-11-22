import type { TableConstraint } from "@repo/contract/object/structure-schema";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject } from "@repo/db/drizzle-schema";

import type { SourceConstraint } from "../postgres/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { tableGoneMessage } from "../crm/capabilities";
import { toCallerObjectSchema } from "../crm/dto";
import { tableChanged } from "../crm/errors";
import { loadObjectSchema, loadObjectSchemas } from "../crm/metadata";
import { assertTablePresent } from "../data-source/drift";
import { openSource } from "../data-source/sources";

const tableKey = (schema: string, table: string) => JSON.stringify([schema, table]);

const withTargetObject = (constraint: SourceConstraint, objects: ReadonlyMap<string, string>) => {
  if (constraint.type !== "foreign_key") {
    return constraint satisfies TableConstraint;
  }

  const { references } = constraint;

  return {
    ...constraint,
    references: {
      ...references,
      object: objects.get(tableKey(references.schema, references.table)) ?? null,
    },
  } satisfies TableConstraint;
};

/** Read-only, whatever the source's access: a table gone since the last sync is refused as changed. */
export const getObjectStructure = async (workspace: WorkspaceContext, ref: string) => {
  const { dataSource: source, object } = await loadObjectSchema(db, workspace.organizationId, ref);

  assertTablePresent({ object });
  const handle = await openSource(source);
  const structure = await handle.reader.structure(object.sourceSchema, object.sourceTable);

  if (structure === null) {
    throw tableChanged(tableGoneMessage(object));
  }

  const siblings = await db
    .select({ schema: crmObject.sourceSchema, slug: crmObject.slug, table: crmObject.sourceTable })
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, workspace.organizationId),
        eq(crmObject.dataSourceId, source.id),
      ),
    );

  const objects = new Map(siblings.map((row) => [tableKey(row.schema, row.table), row.slug]));

  return {
    ...structure,
    constraints: structure.constraints.map((constraint) => withTargetObject(constraint, objects)),
  };
};

export const getObjectDiagram = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(eq(crmObject.organizationId, workspace.organizationId))
    .orderBy(asc(crmObject.position), asc(crmObject.createdAt));

  const schemas = await loadObjectSchemas(
    db,
    workspace.organizationId,
    rows.map((row) => row.id),
  );

  return { objects: schemas.map((schema) => toCallerObjectSchema(workspace, schema)) };
};
