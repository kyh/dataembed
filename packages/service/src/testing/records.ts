import assert from "node:assert/strict";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { listActivity } from "../crm/activity";
import { createRecords } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";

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
  attributeId: string;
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
