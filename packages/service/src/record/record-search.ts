import { isListed } from "@repo/contract/object/object-schema";
import { SEARCHED_OBJECTS } from "@repo/contract/record/record-schema";
import { db } from "@repo/db/drizzle-client";

import { resyncAfterRefusal } from "../data-source/drift.ts";
import { loadObjectSchemas } from "../object/metadata.ts";
import { requireKey } from "../object/object-key.ts";
import { listObjects } from "../object/object-list.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { OpenedObject } from "./open-object.ts";
import { openObject, openPresentFromRows, selectColumns } from "./open-object.ts";
import { pageOf, rowsQueryOf, searchColumnsOf } from "./record-query.ts";
import { labelColumnOf, labelText } from "./reference-labels.ts";

const searchObject = async (opened: OpenedObject, query: string, limit: number) => {
  requireKey(opened.object);
  const labelColumn = labelColumnOf(opened);

  const search = query
    ? {
        columns: labelColumn === null ? searchColumnsOf(opened) : [labelColumn],
        text: query,
      }
    : null;

  const page = await pageOf(
    opened,
    { ...rowsQueryOf(opened, null, {}), search },
    {
      cursor: null,
      limit,
      select: selectColumns(opened, opened.label ? [opened.label] : []),
      sorts: labelColumn === null ? [] : [{ column: labelColumn, direction: "asc" }],
    },
  );

  return page.rows.flatMap((row) => {
    if (row.id === null) {
      return [];
    }

    const text = labelColumn === null ? null : labelText(row.values[labelColumn]);

    return [
      {
        id: row.id,
        label: text ?? row.id,
        object: opened.object.slug,
      },
    ];
  });
};

/**
 * `limit` is per object. One that names none searches the first listed ones with a key; an object
 * whose search fails (its source down, its table gone but not yet flagged) is named in `skipped`
 * instead of failing the others.
 */
export const searchRecords = async (
  workspace: WorkspaceContext,
  input: { limit: number; object?: string; query: string },
) => {
  const query = input.query.trim();

  if (input.object !== undefined) {
    const opened = await openObject(workspace, input.object);

    return { results: await searchObject(opened, query, input.limit) };
  }

  const { objects: listed } = await listObjects(workspace);

  const searched = await loadObjectSchemas(
    db,
    workspace.workspaceId,
    listed
      .filter((object) => isListed(object) && object.keyColumns !== null)
      .slice(0, SEARCHED_OBJECTS)
      .map((object) => object.id),
  );

  const settled = await Promise.allSettled(
    searched.map(
      async (rows) =>
        await searchObject(await openPresentFromRows(workspace, rows), query, input.limit),
    ),
  );

  const results = settled.flatMap((found) => (found.status === "fulfilled" ? found.value : []));

  const skipped = searched
    .filter((_, index) => settled[index]?.status === "rejected")
    .map((rows) => rows.object.slug);

  const failures: unknown[] = [];

  for (const found of settled) {
    if (found.status === "rejected") {
      failures.push(found.reason);
    }
  }

  await resyncAfterRefusal(workspace.workspaceId, failures);

  return skipped.length > 0 ? { results, skipped } : { results };
};
