import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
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
  addNote: workspaceProcedure({
    summary: "Add a note to a record's timeline",
    description: "Adds a note to a record's timeline, as the person this credential acts for.",
    access: agentWrite("write", ["activity"]),
  })
    .input(addNoteInput)
    .output(z.object({ entry: activityEntrySchema })),

  feed: workspaceProcedure({
    summary: "Read home's feed",
    description:
      "Home's feed: the newest activity as the rows home shows, a run of one person's layout changes to one place folded into its newest entry with their count.",
    access: {
      callers: "people",
      kind: "read",
      reason: "Home's folded reading of the activity: activity_list has every entry.",
    },
  }).output(activityFeedSchema),

  list: workspaceProcedure({
    summary: "List activity",
    description:
      "The workspace's activity, newest first: records created, changed (values before and after, with the evidence given) and deleted, imports, notes, changes to views, page layouts, workspace plugins, fields and objects, plugin deletes and SQL runs, each with who made it and its undo.state (undoable, undone or refused). Narrow it to an object, one record (object and recordId), some kinds, or one agent session. A change made only for oneself is listed to its maker alone.",
    access: AGENT_READ,
  })
    .input(listActivityInput)
    .output(activityPageSchema),

  undo: workspaceProcedure({
    summary: "Undo activity",
    description: `Undoes 1–${MAX_UNDO_ENTRIES} entries of the activity log, all or none: record edits (one object at a time) go back, refused if a value changed since (named); view, page layout, workspace plugin, field and object changes go back except what changed since (refused if all of it did); a reorder, only if nothing it moved has moved. Pass a write's activityIds, or undoable entries from activity_list. Record creates and deletes, imports' added records, view creates, SQL runs and plugin deletes are final (a deleted plugin's earlier changes too); a view's delete isn't. Undoing an undo redoes it. Your own entries; owners and admins anyone's.`,
    access: agentWrite(
      "write",
      [
        "activity",
        "actions",
        "layouts",
        "objects",
        "plugins",
        "records",
        "savedQueries",
        "viewLinks",
      ],
      { destructive: true, forOneself: true },
    ),
  })
    .input(undoActivityInput)
    .output(z.object({ activityIds: activityIdsSchema })),
};
