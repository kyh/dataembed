import assert from "node:assert/strict";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";

import { listActivity } from "../activity/activity.ts";
import { createRecords } from "../record/record-writes.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

export const fieldOf = (object: ObjectDetail, columnName: string) => {
  const found = object.fields.find((candidate) => candidate.sourceColumn === columnName);
  assert.ok(found, `field for ${columnName}`);

  return found;
};

export const fieldId = (object: ObjectDetail, slug: string) => {
  const found = object.fields.find((candidate) => candidate.slug === slug);
  assert.ok(found, `field ${slug}`);

  return found.id;
};

export const createRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; values: Readonly<Record<string, JsonValue>> },
) => {
  const {
    records: [record],
    ...rest
  } = await createRecords(workspace, {
    object: input.object,
    records: [{ values: input.values }],
  });

  assert.ok(record, "the created record");

  return { record, ...rest };
};

interface LoggedChange {
  after: JsonValue;
  fieldId: string;
  before?: JsonValue;
}

export const recordTimeline = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; recordId: string },
) => {
  const { entries } = await listActivity(workspace, input);

  return entries.map((entry) => {
    const changes: readonly LoggedChange[] =
      "changes" in entry && entry.cleared !== true ? entry.changes : [];

    return { actor: entry.actor, changes, id: entry.id, kind: entry.kind, undo: entry.undo };
  });
};
