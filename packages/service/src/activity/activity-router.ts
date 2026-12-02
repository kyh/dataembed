import { os, requireWorkspace } from "../orpc.ts";
import { addNote, listActivity, listFeed, undoActivity } from "./activity.ts";

const activity = os.activity.use(requireWorkspace);

export const activityRouter = {
  addNote: activity.addNote.handler(
    async ({ context, input }) => await addNote(context.workspace, input),
  ),
  feed: activity.feed.handler(async ({ context }) => await listFeed(context.workspace)),
  list: activity.list.handler(
    async ({ context, input }) => await listActivity(context.workspace, input),
  ),
  undo: activity.undo.handler(
    async ({ context, input }) => await undoActivity(context.workspace, input),
  ),
};
