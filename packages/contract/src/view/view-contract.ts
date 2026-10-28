import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { access } from "../access";
import type { View } from "../crm/view-schema";
import { createViewInput, updateViewInput, viewRefInput } from "../crm/view-schema";

export const viewContract = {
  create: oc
    .meta(
      openapi({
        description:
          "Saves a view of an object's records: columns, filter, sorts and row height, naming attributes by slug. Parts left out start empty (every column, no filter). records_list takes its id as viewId.",
        summary: "Create a view",
      }),
      access({ callers: "agents", kind: "write", role: "member", scope: "schema:write" }),
    )
    .input(createViewInput)
    .output(type<{ view: View }>()),

  delete: oc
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

  update: oc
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
