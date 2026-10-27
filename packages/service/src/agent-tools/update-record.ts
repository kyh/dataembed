import { z } from "zod";

import { updateRecord as patchRecord } from "../crm/records";
import { hasScope } from "../workspace/workspace-context";
import { defineAgentTool } from "./agent-tool";
import { compactWarning, compactWritten } from "./compact";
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
    "Changes some values of one record (keyed by attribute slug; the others are kept) and returns the updated record (only its id without the records:read scope). Read-only, system and key attributes can't be changed. A result with a warning was saved: don't redo it. RECORDING_DELAYED means its activity and field values are still being recorded (the returned fields don't include them yet); VALUES_NOT_KEPT means the warning's attributeIds weren't kept because the record was deleted at the same time. An OUTCOME_UNKNOWN error means the connection broke while saving: get_record the ids it names before writing again. A result with only an id and a note was saved too, but couldn't be read back: don't repeat it; read it with get_record.",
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
      updated: compactWritten(index, record, { canRead: hasScope(workspace, "records:read") }),
      ...compactWarning(warning),
    };
  },
  inputSchema: updateRecordInput,
  label: (input) => `Update ${input.object} ${input.recordId}`,
  name: "update_record",
  scope: "records:write",
  title: "Update a record",
});
