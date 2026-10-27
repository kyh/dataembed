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
    "Creates one record with the given values (keyed by attribute slug) and returns it (only its id without the records:read scope). Check describe_workspace for required attributes, select options and reference targets first, and look for an existing record with query_records before creating a likely duplicate. A result with a warning was saved: don't create it again (that makes a duplicate). RECORDING_DELAYED means its activity and field values are still being recorded (the returned fields don't include them yet); VALUES_NOT_KEPT means the warning's attributeIds weren't kept because the record was deleted at the same time. An OUTCOME_UNKNOWN error means the connection broke while saving: get_record the ids it names before writing again. A result with only an id and a note was saved too, but couldn't be read back: don't create it again; read it with get_record.",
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
