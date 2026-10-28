import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { protectedBase } from "../base";
import type { View } from "../crm/view-schema";
import { viewConfigPatchSchema, viewConfigSchema } from "../crm/view-schema";
import { objectRefSchema } from "../crm/ref-schema";

export const createViewInput = z.object({
  /** Missing parts start empty: every column, no filter, no sorts. */
  config: viewConfigSchema.optional(),
  name: z.string().trim().min(1).max(80),
  object: objectRefSchema,
});
export type CreateViewInput = z.infer<typeof createViewInput>;

/** A saved view of an object: the object, and the view's id or its name there. */
export const viewRefInput = z.object({
  object: objectRefSchema,
  view: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The view's name (or its id, when two of the object's views share a name)"),
});
export type ViewRefInput = z.infer<typeof viewRefInput>;

export const updateViewInput = viewRefInput.extend({
  config: viewConfigPatchSchema
    .optional()
    .describe("Only the parts to change; the rest of the stored config is kept"),
  name: z.string().trim().min(1).max(80).optional().describe("A new name for the view"),
});
export type UpdateViewInput = z.infer<typeof updateViewInput>;

export const viewContract = {
  create: protectedBase
    .meta(
      openapi({
        description:
          "Saves a view of an object's records: columns, filter, sorts, search and row height, naming attributes by slug. Parts left out start empty (every column, no filter). records_list takes its id as viewId.",
        summary: "Create a view",
      }),
      access({ callers: "agents", kind: "write", role: "member", scope: "schema:write" }),
    )
    .input(createViewInput)
    .output(type<{ view: View }>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Deletes a saved view of an object, named by its name (objects_get lists them). An object's last view can't be deleted.",
        summary: "Delete a view",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(viewRefInput)
    .output(type<{ deleted: boolean }>()),

  update: protectedBase
    .meta(
      openapi({
        description:
          "Renames a view of an object (named by its current name) or changes part of its config: the parts given replace the stored ones (columns, sorts and filter conditions each as a whole list), the rest is kept. objects_get shows a view's config.",
        summary: "Update a view",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(updateViewInput)
    .output(type<{ view: View }>()),
};
