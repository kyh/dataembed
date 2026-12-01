import { os, requireWorkspace } from "../orpc.ts";
import { addNote, listActivity, undoActivity } from "./activity.ts";

const activity = os.activity.use(requireWorkspace);

export const activityRouter = {
  addNote: activity.addNote.handler(
    async ({ context, input }) => await addNote(context.workspace, input),
  ),
  list: activity.list.handler(
    async ({ context, input }) => await listActivity(context.workspace, input),
  ),
  undo: activity.undo.handler(
    async ({ context, input }) => await undoActivity(context.workspace, input),
  ),
};
