import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { protectedBase } from "../base";
import type { View } from "../crm/view-schema";
import { viewConfigSchema } from "../crm/view-schema";

export const createViewInput = z.object({
  config: viewConfigSchema.optional(),
  name: z.string().trim().min(1).max(80),
  objectId: z.uuid(),
});
export type CreateViewInput = z.infer<typeof createViewInput>;

export const updateViewInput = z.object({
  config: viewConfigSchema.optional(),
  id: z.uuid(),
  name: z.string().trim().min(1).max(80).optional(),
});
export type UpdateViewInput = z.infer<typeof updateViewInput>;

export const viewIdInput = z.object({ id: z.uuid() });

export const viewContract = {
  create: protectedBase
    .meta(openapi({ summary: "Create a view" }))
    .input(createViewInput)
    .output(type<{ view: View }>()),

  delete: protectedBase
    .meta(
      openapi({
        description: "Deletes a view. An object's last view cannot be deleted.",
        summary: "Delete a view",
      }),
    )
    .input(viewIdInput)
    .output(type<{ deleted: boolean }>()),

  update: protectedBase
    .meta(openapi({ summary: "Update a view" }))
    .input(updateViewInput)
    .output(type<{ view: View }>()),
};
