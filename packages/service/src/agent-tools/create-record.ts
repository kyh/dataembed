import { z } from "zod";

import { createRecord as insertRecord } from "../crm/records";
import { defineAgentTool } from "./agent-tool";
import { compactRecord, LIST_TEXT_LIMIT } from "./compact";
import { openObjectIndex } from "./object-index";
import { objectReference, toValuesById, valuesInput } from "./references";

const createRecordInput = z.object({ object: objectReference, values: valuesInput });

export const createRecord = defineAgentTool({
  description:
    "Creates one record with the given values (keyed by attribute slug) and returns it. Check describe_workspace for required attributes, select options and reference targets first, and look for an existing record with query_records before creating a likely duplicate.",
  effects: { destructive: false, idempotent: false, openWorld: false, writes: true },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { record } = await insertRecord(workspace, {
      object: index.object.id,
      values: toValuesById(index, input.values),
    });
    return {
      created: compactRecord(index, record, { referenceLabels: {}, textLimit: LIST_TEXT_LIMIT }),
      object: index.object.slug,
    };
  },
  inputSchema: createRecordInput,
  label: (input) => `Create a record in ${input.object}`,
  name: "create_record",
  scope: "records:write",
  title: "Create a record",
});
