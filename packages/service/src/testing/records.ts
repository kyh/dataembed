/**
 * Test-only helpers for record-service suites: one record through `createRecords` (which takes
 * 1–100) in the shape most record tests write, and a record's timeline. Not imported by
 * application code.
 */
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

/** A logged field: a create's has no `before`. */
interface LoggedChange {
  after: JsonValue;
  attributeId: string;
  before?: JsonValue;
}

/** A record's timeline, newest first: each entry's kind, actor and the values it logged. */
export const recordTimeline = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; recordId: string },
) => {
  const { entries } = await listActivity(workspace, input);
  return entries.map((entry) => {
    const changes: readonly LoggedChange[] = "changes" in entry ? entry.changes : [];
    return { actor: entry.actor, changes, id: entry.id, kind: entry.kind, undo: entry.undo };
  });
};
