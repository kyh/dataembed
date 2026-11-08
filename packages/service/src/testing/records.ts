/**
 * Test-only helpers for record-service suites: one record through `createRecords` (which takes
 * 1–100) in the shape most record tests write, a written record as stored, an overlay attribute
 * to write values of, and a matcher for the errors writes fail with. Not imported by application
 * code.
 */
import assert from "node:assert/strict";

import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { WrittenRecord } from "@repo/contract/record/record-schema";
import { db } from "@repo/db/drizzle-client";

import { attributeSlotFor } from "../crm/managed-objects";
import { requireObjectRow } from "../crm/metadata";
import { insertAttributeRow } from "../crm/metadata-store";
import { createRecords } from "../crm/records";
import { toSlug } from "../crm/slugs";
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
 * An attribute named `label` (text unless `type` says otherwise) on an object with its values in
 * our database only, on a managed object too; returns its id. Stored directly: no field type the
 * app registers is overlay on a managed object, and the record service still reads and writes
 * such values.
 */
export const overlayAttribute = async (
  workspace: WorkspaceContext,
  objectId: string,
  label = "Note",
  type: CoreAttributeType = "text",
) => {
  const object = await requireObjectRow(db, workspace.organizationId, objectId);
  const { position, slug } = await attributeSlotFor(db, object, label, toSlug(label, "field"));
  const row = await insertAttributeRow(db, {
    config: {},
    description: null,
    label,
    objectId: object.id,
    organizationId: workspace.organizationId,
    position,
    slug,
    storage: "overlay",
    type,
  });
  return row.id;
};
