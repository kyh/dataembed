import { z } from "zod";

import { createRecord as insertRecord } from "../crm/records";
import { hasScope } from "../workspace/workspace-context";
import { defineAgentTool } from "./agent-tool";
import { compactWarning, compactWritten } from "./compact";
import { openObjectIndex } from "./object-index";
import { objectReference, toValuesById, valuesInput } from "./references";

const createRecordInput = z.object({ object: objectReference, values: valuesInput });

export const createRecord = defineAgentTool({
  description:
    "Creates one record with the given values (keyed by attribute slug) and returns it (only its id without the records:read scope). Check describe_workspace for required attributes, select options and reference targets first, and look for an existing record with query_records before creating a likely duplicate. A result with a warning was saved, but its activity or some field values weren't: don't retry (that creates a duplicate); re-apply the warning's attributeIds with update_record. A result with only an id and a note was saved too, but couldn't be read back: don't create it again; read it with get_record.",
  effects: { destructive: false, idempotent: false, openWorld: false, writes: true },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { record, warning } = await insertRecord(workspace, {
      object: index.object.id,
      values: toValuesById(index, input.values),
    });
    return {
      created: compactWritten(index, record, { canRead: hasScope(workspace, "records:read") }),
      object: index.object.slug,
      ...compactWarning(warning),
    };
  },
  inputSchema: createRecordInput,
  label: (input) => `Create a record in ${input.object}`,
  name: "create_record",
  scope: "records:write",
  title: "Create a record",
});
