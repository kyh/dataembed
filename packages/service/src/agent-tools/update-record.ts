import { z } from "zod";

import { updateRecord as patchRecord } from "../crm/records";
import { hasScope } from "../workspace/workspace-context";
import { defineAgentTool } from "./agent-tool";
import { compactRecord, compactWarning, LIST_TEXT_LIMIT } from "./compact";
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
    "Changes some values of one record (keyed by attribute slug; the others are kept) and returns the updated record (only its id without the records:read scope). Read-only, system and key attributes can't be changed. A result with a warning was saved, but its activity or some field values weren't: don't retry; re-apply the warning's attributeIds with update_record.",
  effects: { destructive: true, idempotent: true, openWorld: false, writes: true },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { record, warning } = await patchRecord(workspace, {
      object: index.object.id,
      recordId: input.recordId,
      values: toValuesById(index, input.values),
    });
    return {
      object: index.object.slug,
      // A caller that can't read records gets back only the id it wrote.
      updated: hasScope(workspace, "records:read")
        ? compactRecord(index, record, { referenceLabels: {}, textLimit: LIST_TEXT_LIMIT })
        : { id: record.id },
      ...compactWarning(warning),
    };
  },
  inputSchema: updateRecordInput,
  label: (input) => `Update ${input.object} ${input.recordId}`,
  name: "update_record",
  scope: "records:write",
  title: "Update a record",
});
