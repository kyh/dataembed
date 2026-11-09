/** The workspace's activity log and its undo (`./activity-schema`). */
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { workspaceBase } from "../base";
import {
  activityEntrySchema,
  activityIdsSchema,
  activityPageSchema,
  commentInput,
  listActivityInput,
  MAX_UNDO_ENTRIES,
  undoActivityInput,
} from "./activity-schema";

export const activityContract = {
  comment: workspaceBase
    .meta(
      openapi({
        description: "Adds a note to a record's timeline, as the person this credential acts for.",
        summary: "Add a note to a record's timeline",
      }),
      access({ callers: "agents", invalidates: ["activity"], kind: "write", scope: "write" }),
    )
    .input(commentInput)
    .output(z.object({ entry: activityEntrySchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's activity, newest first: records created, changed (each change with its values before and after, and the evidence given) and deleted, imports, notes, changes to views, page layouts and workspace plugins, plugin deletes and schema changes, each with who made it and whether you may undo it (undo). Narrow it to an object, one record (object and recordId), some kinds, or one agent session. A change someone made only for themselves is listed to them alone.",
        summary: "List activity",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(listActivityInput)
    .output(activityPageSchema),

  undo: workspaceBase
    .meta(
      openapi({
        description: `Undoes 1–${MAX_UNDO_ENTRIES} entries of the activity log, all or none: record edits (of one object at a time) get their values from before back; view, page layout and workspace plugin changes are put back. Pass the activityIds a write returned, or entries activity_list marks undoable. A value changed since is CONFLICT, naming it, and nothing is undone. Record creates and deletes, imports' added records, view creates, schema changes and plugin deletes are final (a deleted plugin's earlier changes too); a view's delete isn't. Undoing an undo redoes it. Your own entries; owners and admins anyone's.`,
        summary: "Undo activity",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: ["activity", "layouts", "objects.get", "plugins", "records"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(undoActivityInput)
    .output(z.object({ activityIds: activityIdsSchema })),
};
