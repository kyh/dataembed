import { addNote, listActivity, undoActivity } from "./activity";
import { os, requireWorkspace } from "../orpc";

const activity = os.activity.use(requireWorkspace);

export const activityRouter = {
  addNote: activity.addNote.handler(({ context, input }) => addNote(context.workspace, input)),
  list: activity.list.handler(({ context, input }) => listActivity(context.workspace, input)),
  undo: activity.undo.handler(({ context, input }) => undoActivity(context.workspace, input)),
};
