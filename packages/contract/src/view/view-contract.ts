import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { access } from "../access";
import type { View } from "../crm/view-schema";
import {
  createViewInput,
  reorderViewsInput,
  updateViewInput,
  viewRefInput,
} from "../crm/view-schema";

export const viewContract = {
  create: oc
    .meta(
      openapi({
        description:
          "Saves a view of an object's records: its type (table, the default, or a plugin's such as kanban/board, a board grouped by a select field: options { groupBy: \"stage\" }), columns, filter, sorts and row height, naming attributes by slug; personal: true keeps it to you. One call makes a board of Deals by stage. workspace_describe lists the view types and their options. records_list takes its id as viewId.",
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
          "Deletes a saved view of an object, named by its name (objects_get lists them). An object's last shared view can't be deleted.",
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

  reorder: oc
    .meta(
      openapi({
        description:
          "Sets the order of an object's views (the tabs above its records), naming every view you see once; other members' personal views keep their places.",
        summary: "Reorder views",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(reorderViewsInput)
    .output(type<{ ok: boolean }>()),

  update: oc
    .meta(
      openapi({
        description:
          "Renames a view, changes part of its shared config (the parts given replace the stored ones), switches its type (each type keeps its options, so switching back restores them), merges options into its type's, or makes it personal or shared. objects_get shows a view's type, config and options.",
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
