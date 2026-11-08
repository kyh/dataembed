import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import {
  createViewInput,
  reorderViewsInput,
  saveViewForEveryoneInput,
  updateViewInput,
  viewRefInput,
  viewSchema,
} from "../crm/view-schema";

/**
 * Every view write invalidates `objects.get` (views are read with their object) and the activity
 * log it adds to; `activity.undo` undoes it by the `activityIds` it returns.
 */
export const viewContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Saves a view of an object's records for everyone: its type (table, the default, or a plugin's such as kanban/board, a board grouped by a select field: options { groupBy: \"stage\" }), columns, filter, sorts and row height, naming attributes by slug. One call makes a board of Deals by stage. workspace_describe lists the view types and their options. records_list takes its id as viewId. Owners and admins only.",
        summary: "Create a view",
      }),
      access({
        callers: "agents",
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(createViewInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),

  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a saved view of an object for everyone, named by its name (objects_get lists them). An object's last view can't be deleted. Owners and admins only.",
        summary: "Delete a view",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(viewRefInput)
    .output(z.object({ activityIds: activityIdsSchema, deleted: z.boolean() })),

  reorder: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the order of an object's views (the tabs above its records) for everyone, naming every view once. Owners and admins only.",
        summary: "Reorder views",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(reorderViewsInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  saveForEveryone: workspaceBase
    .meta(
      openapi({
        description:
          "Changes a view for everyone in the workspace: promote makes the person's own changes to it everyone's (true: all of them, or the parts named), then reset puts parts of everyone's view back to the defaults, then config, options and type change it as views_update would, and name renames it. Only when asked to change it for everyone: views_update is the default. Owners and admins only.",
        summary: "Save a view for everyone",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(saveViewForEveryoneInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes a view for the person you act for only: part of its shared config (the parts given replace theirs), its type (each type keeps its options, so switching back restores them), or its type's options (merged); reset puts parts back to everyone's. The default for any change a person asks for; views_save_for_everyone changes it for everyone. objects_get shows a view's type, config, options and which parts are the person's own (mine).",
        summary: "Update a view",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["objects.get", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateViewInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),
};
