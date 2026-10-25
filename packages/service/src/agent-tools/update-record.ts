import { z } from "zod";

import { updateRecord as patchRecord } from "../crm/records";
import { defineAgentTool } from "./agent-tool";
import { compactRecord, LIST_TEXT_LIMIT } from "./compact";
import { openObjectIndex } from "./object-index";
import { objectReference, recordIdInput, toValuesById, valuesInput } from "./references";

const updateRecordInput = z.object({
  object: objectReference,
  recordId: recordIdInput,
  values: valuesInput.describe(
    "Only the values to change, keyed by attribute slug; null clears a value. Values not given are kept.",
  ),
});

export const updateRecord = defineAgentTool({
  description:
    "Changes some values of one record (keyed by attribute slug; the others are kept) and returns the updated record. Read-only, system and key attributes can't be changed.",
  effects: { destructive: true, idempotent: true, openWorld: false, writes: true },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { record } = await patchRecord(workspace, {
      object: index.object.id,
      recordId: input.recordId,
      values: toValuesById(index, input.values),
    });
    return {
      object: index.object.slug,
      updated: compactRecord(index, record, { referenceLabels: {}, textLimit: LIST_TEXT_LIMIT }),
    };
  },
  inputSchema: updateRecordInput,
  label: (input) => `Update ${input.object} ${input.recordId}`,
  name: "update_record",
  scope: "records:write",
  title: "Update a record",
});
