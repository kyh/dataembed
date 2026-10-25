import {
  commentOnRecord,
  createRecord,
  deleteRecords,
  getRecord,
  listRecordEvents,
  listRecords,
  relatedRecords,
  searchRecords,
  updateRecord,
  updateRecords,
} from "../crm/records";
import { os, requireWorkspace } from "../orpc";

const read = os.records.use(requireWorkspace("records:read"));
const write = os.records.use(requireWorkspace("records:write"));

export const recordsRouter = {
  comment: write.comment.handler(({ context, input }) => commentOnRecord(context.workspace, input)),
  create: write.create.handler(({ context, input }) => createRecord(context.workspace, input)),
  delete: write.delete.handler(({ context, input }) => deleteRecords(context.workspace, input)),
  events: read.events.handler(({ context, input }) => listRecordEvents(context.workspace, input)),
  get: read.get.handler(({ context, input }) => getRecord(context.workspace, input)),
  list: read.list.handler(({ context, input }) => listRecords(context.workspace, input)),
  related: read.related.handler(({ context, input }) => relatedRecords(context.workspace, input)),
  search: read.search.handler(({ context, input }) => searchRecords(context.workspace, input)),
  update: write.update.handler(({ context, input }) => updateRecord(context.workspace, input)),
  updateMany: write.updateMany.handler(({ context, input }) =>
    updateRecords(context.workspace, input),
  ),
};
