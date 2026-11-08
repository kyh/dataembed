/**
 * Test-only helper for record-service suites: one record through `createRecords` (which takes
 * 1–100) in the shape most record tests write. Not imported by application code.
 */
import assert from "node:assert/strict";

import type { JsonValue } from "@repo/contract/crm/value-schema";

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
