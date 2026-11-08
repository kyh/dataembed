import { commentOn, listActivity, undoActivity } from "../crm/activity";
import { os, requireWorkspace } from "../orpc";

const activity = os.activity.use(requireWorkspace);

/** The activity log and its undo. */
export const activityRouter = {
  comment: activity.comment.handler(({ context, input }) => commentOn(context.workspace, input)),
  list: activity.list.handler(({ context, input }) => listActivity(context.workspace, input)),
  undo: activity.undo.handler(({ context, input }) => undoActivity(context.workspace, input)),
};
