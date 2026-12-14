import { z } from "zod";

import { agentWrite } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { workspaceProcedure } from "../base.ts";
import {
  askFilterInput,
  createViewInput,
  reorderViewsInput,
  saveViewForEveryoneInput,
  updateViewInput,
  viewRefInput,
  viewSchema,
} from "./view-schema.ts";

/** Views are read with their object, so every view write invalidates `objects.get`. */
export const viewContract = {
  askFilter: workspaceProcedure({
    summary: "Ask AI for a view's filter",
    description:
      "Turns a description of the records wanted into the view's filter (and its sort, when an order is asked for), for the person alone (Just me), with Undo: one model call that reads the object's fields, never its records. Counted in the workspace's AI use.",
    access: {
      callers: "people",
      invalidates: ["objects.get", "activity"],
      kind: "write",
      openWorld: true,
      reason:
        "An agent writes a view's filter itself, with views_update; asking a second model would only spend twice. People ask in the filter menu.",
    },
  })
    .input(askFilterInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),

  create: workspaceProcedure({
    summary: "Create a view",
    description:
      "Saves a view of an object's records for everyone: its type (table, the default, or a plugin's such as kanban/board, a board grouped by a select field: options { groupBy: \"stage\" }), columns, filter, sorts and row height, naming fields by slug. One call makes a board of Deals by stage. workspaces_describe lists the view types and their options. records_list takes its id as viewId.",
    access: agentWrite("admin", ["objects.get", "activity"]),
  })
    .input(createViewInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),

  delete: workspaceProcedure({
    summary: "Delete a view",
    description:
      "Deletes a view for everyone, by name (objects_get lists them). Refused for an object's last view or one with an open public link.",
    access: agentWrite("admin", ["objects.get", "viewLinks", "activity"], {
      destructive: true,
      idempotent: true,
    }),
  })
    .input(viewRefInput)
    .output(z.object({ activityIds: activityIdsSchema, deleted: z.boolean() })),

  reorder: workspaceProcedure({
    summary: "Reorder views",
    description:
      "Sets the order of an object's views (the tabs above its records) for everyone, naming every view once.",
    access: agentWrite("admin", ["objects.get", "activity"], { idempotent: true }),
  })
    .input(reorderViewsInput)
    .output(z.object({ activityIds: activityIdsSchema, ok: z.boolean() })),

  saveForEveryone: workspaceProcedure({
    summary: "Save a view for everyone",
    description:
      "Changes a view for everyone, only when asked to: promote makes the person's own changes everyone's (true: all, or the parts named), then reset puts parts of everyone's view back to the defaults, then config, options and type change it as views_update would, and name renames it.",
    access: agentWrite("admin", ["objects.get", "activity"], { idempotent: true }),
  })
    .input(saveViewForEveryoneInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),

  update: workspaceProcedure({
    summary: "Update a view",
    description:
      "Changes a view for the person you act for only, the default for a change they ask for: parts of its config (each given part replaces theirs), its type (each keeps its options, so switching back restores them) or its type's options (merged); reset puts parts back to everyone's. objects_get shows which parts are the person's own (mine).",
    access: agentWrite("write", ["objects.get", "activity"], {
      forOneself: true,
      idempotent: true,
    }),
  })
    .input(updateViewInput)
    .output(z.object({ activityIds: activityIdsSchema, view: viewSchema })),
};
