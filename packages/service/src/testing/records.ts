/**
 * Test-only helpers for record-service suites: one record through `createRecords` (which takes
 * 1–100) in the shape most record tests write, a written record as stored, an overlay attribute
 * to write values of, and a matcher for the errors writes fail with. Not imported by application
 * code.
 */
import assert from "node:assert/strict";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { WrittenRecord } from "@repo/contract/record/record-schema";

import { createAttribute } from "../crm/attributes";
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

/** A written record as stored; fails the test when the write returned its id alone. */
export const readBackOf = (record: WrittenRecord | undefined) => {
  assert.ok(record?.readBack, `record ${record?.id ?? "(none)"} was read back`);
  return record;
};

/**
 * An overlay attribute named `label` on an object (an AI one: overlay on managed objects too, its
 * values in our database only); returns its id.
 */
export const overlayAttribute = async (
  workspace: WorkspaceContext,
  objectId: string,
  label = "Note",
) => {
  const { attribute } = await createAttribute(workspace, {
    config: { plugin: { prompt: `${label}?` } },
    label,
    object: objectId,
    type: "ai-enrich/ai",
  });
  assert.equal(attribute.storage, "overlay");
  return attribute.id;
};
