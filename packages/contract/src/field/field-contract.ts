import { z } from "zod";

import { agentWrite } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceProcedure } from "../base.ts";
import { SCHEMA_READS } from "../object/object-contract.ts";
import { fieldRefInput, reorderFieldsInput, updateFieldInput } from "../object/object-schema.ts";
import { fieldSchema } from "./field-schema.ts";

export const fieldContract = {
  delete: workspaceProcedure({
    summary: "Delete a missing field",
    description:
      "Deletes a field whose column is gone from its table (missing in objects_get), and its settings for good: confirm with the user first. A column that comes back returns as a new field. A key field, or one whose column is still there, is refused: hide it with fields_update (hidden).",
    access: agentWrite("admin", ["objects", "records.get", "records.related", "layouts"], {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(fieldRefInput)
    .output(z.object({ deleted: z.boolean() })),

  reorder: workspaceProcedure({
    summary: "Reorder an object's fields",
    description:
      "Sets the order of an object's fields in the app. Name every field of the object, in the new order.",
    access: agentWrite("write", ["objects.get", "activity"], { idempotent: true }),
  })
    .input(reorderFieldsInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  update: workspaceProcedure({
    summary: "Update a field",
    description:
      "Renames, describes, hides (hidden) or reconfigures a field. config is merged into the stored config: give only what changes ({ ai: { prompt } } keeps an AI field's other settings; a list such as options replaces the whole list).",
    access: agentWrite("write", [...SCHEMA_READS, "activity"], { idempotent: true }),
  })
    .input(updateFieldInput)
    .output(z.object({ activityIds: activityIdsSchema, field: fieldSchema })),
};
