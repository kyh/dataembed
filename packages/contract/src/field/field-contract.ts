import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import { SCHEMA_READS } from "../object/object-contract";
import {
  attributeRefInput,
  reorderAttributesInput,
  updateAttributeInput,
} from "../object/object-schema";
import { attributeSchema } from "./field-schema";

export const attributeContract = {
  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a field whose column is gone from its table (missing in objects_get), and its settings for good: confirm with the user first. A column that comes back returns as a new field. A key field, or one whose column is still there, is refused: hide it with attributes_update (hidden).",
        summary: "Delete a missing field",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["objects", "records.get", "records.related", "layouts"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(attributeRefInput)
    .output(z.object({ deleted: z.boolean() })),

  reorder: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the order of an object's fields in the app. Name every field of the object, in the new order.",
        summary: "Reorder an object's fields",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(reorderAttributesInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Renames, describes, hides (hidden) or reconfigures a field. config is merged into the stored config: give only what changes ({ ai: { prompt } } keeps an AI field's other settings; a list such as options replaces the whole list).",
        summary: "Update a field",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: [...SCHEMA_READS, "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateAttributeInput)
    .output(z.object({ activityIds: activityIdsSchema, attribute: attributeSchema })),
};
