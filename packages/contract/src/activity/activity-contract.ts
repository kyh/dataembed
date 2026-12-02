import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  activityEntrySchema,
  activityFeedSchema,
  activityIdsSchema,
  activityPageSchema,
  addNoteInput,
  listActivityInput,
  MAX_UNDO_ENTRIES,
  undoActivityInput,
} from "./activity-schema.ts";

export const activityContract = {
  addNote: workspaceBase
    .meta(
      openapi({
        description: "Adds a note to a record's timeline, as the person this credential acts for.",
        summary: "Add a note to a record's timeline",
      }),
      access({ callers: "agents", invalidates: ["activity"], kind: "write", scope: "write" }),
    )
    .input(addNoteInput)
    .output(z.object({ entry: activityEntrySchema })),

  feed: workspaceBase
    .meta(
      openapi({
        description:
          "Home's feed: the newest activity as the rows home shows, a run of one person's layout changes to one place folded into its newest entry with their count.",
        summary: "Read home's feed",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: "Home's folded reading of the activity: activity_list has every entry.",
      }),
    )
    .output(activityFeedSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's activity, newest first: records created, changed (values before and after, with the evidence given) and deleted, imports, notes, changes to views, page layouts, workspace plugins, fields and objects, plugin deletes and schema changes, each with who made it and its undo.state (undoable, undone or refused). Narrow it to an object, one record (object and recordId), some kinds, or one agent session. A change made only for oneself is listed to its maker alone.",
        summary: "List activity",
      }),
      access(AGENT_READ),
    )
    .input(listActivityInput)
    .output(activityPageSchema),

  undo: workspaceBase
    .meta(
      openapi({
        description: `Undoes 1–${MAX_UNDO_ENTRIES} entries of the activity log, all or none: record edits (one object at a time) get their earlier values back, and a value changed since refuses the call, naming it; view, page layout, workspace plugin, field and object changes are put back except what changed since, which stays (refused if all of it did). Pass the activityIds a write returned, or entries activity_list shows undoable. Record creates and deletes, imports' added records, view creates, schema changes and plugin deletes are final (a deleted plugin's earlier changes too); a view's delete isn't. Undoing an undo redoes it. Your own entries; owners and admins anyone's.`,
        summary: "Undo activity",
      }),
      access({
        callers: "agents",
        destructive: true,
        forOneself: true,
        invalidates: [
          "activity",
          "actions",
          "layouts",
          "objects",
          "plugins",
          "records",
          "savedQueries",
          "viewLinks",
        ],
        kind: "write",
        scope: "write",
      }),
    )
    .input(undoActivityInput)
    .output(z.object({ activityIds: activityIdsSchema })),
};
