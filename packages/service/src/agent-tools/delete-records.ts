import { z } from "zod";

import { deleteRecords as removeRecords } from "../crm/records";
import { defineAgentTool } from "./agent-tool";
import { compactWarning } from "./compact";
import { openObjectIndex } from "./object-index";
import { objectReference, recordIdInput } from "./references";

/** Deletes in one call stay small enough for a person to review. */
export const MAX_DELETE_IDS = 100;

const deleteRecordsInput = z.object({
  object: objectReference,
  recordIds: z.array(recordIdInput).min(1).max(MAX_DELETE_IDS),
});

export const deleteRecords = defineAgentTool({
  description: `Permanently deletes records (up to ${MAX_DELETE_IDS}) of one object from its database, with their AI values. This can't be undone: confirm with the person first. Ids that don't exist are skipped. A result with a RECORDING_DELAYED warning deleted the records; the deletion shows in their activity later: don't retry. An OUTCOME_UNKNOWN error means the connection broke while deleting: get_record the ids it names to see whether they are gone before deleting again.`,
  effects: { destructive: true, idempotent: true, openWorld: false, writes: true },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { deleted, warning } = await removeRecords(workspace, {
      object: index.object.id,
      recordIds: input.recordIds,
    });
    return {
      deleted,
      object: index.object.slug,
      requested: input.recordIds.length,
      ...compactWarning(warning),
    };
  },
  inputSchema: deleteRecordsInput,
  label: (input) =>
    `Delete ${input.recordIds.length} ${input.recordIds.length === 1 ? "record" : "records"} from ${input.object}`,
  name: "delete_records",
  scope: "records:write",
  title: "Delete records",
});
