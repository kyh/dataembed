import {
  commentOnRecord,
  createRecords,
  deleteRecords,
  getRecord,
  listRecordEvents,
  listRecords,
  relatedRecords,
  searchRecords,
  updateRecord,
  updateRecords,
} from "../crm/records";
import { recentActivity } from "../crm/activity";
import { os, requireWorkspace } from "../orpc";

const records = os.records.use(requireWorkspace);

export const recordsRouter = {
  activity: records.activity.handler(({ context }) => recentActivity(context.workspace)),
  comment: records.comment.handler(({ context, input }) =>
    commentOnRecord(context.workspace, input),
  ),
  create: records.create.handler(({ context, input }) => createRecords(context.workspace, input)),
  delete: records.delete.handler(({ context, input }) => deleteRecords(context.workspace, input)),
  events: records.events.handler(({ context, input }) =>
    listRecordEvents(context.workspace, input),
  ),
  get: records.get.handler(({ context, input }) => getRecord(context.workspace, input)),
  list: records.list.handler(({ context, input }) => listRecords(context.workspace, input)),
  related: records.related.handler(({ context, input }) =>
    relatedRecords(context.workspace, input),
  ),
  search: records.search.handler(({ context, input }) => searchRecords(context.workspace, input)),
  update: records.update.handler(({ context, input }) => updateRecord(context.workspace, input)),
  updateMany: records.updateMany.handler(({ context, input }) =>
    updateRecords(context.workspace, input),
  ),
};
