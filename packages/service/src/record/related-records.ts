import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { RelatedRecords } from "@repo/contract/record/record-schema";
import { RELATED_RECORD_LIMIT } from "@repo/contract/record/record-schema";
import { and, asc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import { toField } from "../field/field-dto.ts";
import type { SourceFilter } from "../postgres/source.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { liveFields, openObject, reachedObjects, selectColumns } from "./open-object.ts";
import { pageAndCount, rowsQueryOf } from "./record-query.ts";
import { requireRows, toDataRecords } from "./record-reads.ts";
import { isKeyOf } from "./reference-labels.ts";

const RELATED_REFERENCE_LIMIT = 20;

const inverseReferences = async (workspaceId: string, objectId: string) => {
  const rows = await db
    .select({ field: fieldTable })
    .from(fieldTable)
    .innerJoin(
      objects,
      and(eq(objects.workspaceId, fieldTable.workspaceId), eq(objects.id, fieldTable.objectId)),
    )
    .where(
      and(
        eq(fieldTable.workspaceId, workspaceId),
        eq(fieldTable.type, "record_reference"),
        eq(fieldTable.missing, false),
        eq(objects.missing, false),
        sql`${fieldTable.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    )
    .orderBy(
      asc(objects.position),
      asc(objects.createdAt),
      asc(fieldTable.position),
      asc(fieldTable.createdAt),
    )
    .limit(RELATED_REFERENCE_LIMIT);

  return rows.map((row) => row.field);
};

export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
) => {
  const opened = await openObject(workspace, input.object);

  const [rowOf, references] = await Promise.all([
    requireRows(opened, [input.recordId], []),
    inverseReferences(workspace.workspaceId, opened.object.id),
  ]);

  const record = rowOf(input.recordId);
  const liveColumns = new Set(opened.binding.columns.map((column) => column.column));
  const openOwner = reachedObjects(opened);

  const related = await Promise.all(
    references.map(async (reference) => {
      const mapping = reference.config.reference;

      if (
        mapping?.columns.length !== 1 ||
        !isKeyOf(opened, mapping.targetColumns) ||
        !mapping.targetColumns.every((column) => liveColumns.has(column))
      ) {
        return null;
      }

      const owner = await openOwner(reference.objectId);
      const owning = owner.byId.get(reference.id);

      if (!owning || !hasLiveColumn(owning)) {
        return null;
      }

      const requested = liveFields(owner.fields);

      const filter: SourceFilter = {
        conditions: [{ column: owning.sourceColumn, operator: "eq", value: record.id }],
        join: "and",
      };

      const [page, total] = await pageAndCount(owner, rowsQueryOf(owner, filter, {}), {
        cursor: null,
        limit: RELATED_RECORD_LIMIT,
        select: selectColumns(owner, requested),
        sorts: [],
      });

      return {
        field: toField(owning, owner.dto),
        fields: owner.fields.map((row) => toField(row, owner.dto)),
        object: owner.dto,
        records: toDataRecords(owner, page.rows, requested),
        total: total ?? {
          count: page.rows.length,
          kind: page.nextCursor === null ? "exact" : "at_least",
        },
      } satisfies RelatedRecords | null;
    }),
  );

  return { related: related.filter((group) => group !== null) };
};
