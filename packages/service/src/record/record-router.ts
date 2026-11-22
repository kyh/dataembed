import { os, requireWorkspace } from "../orpc";
import { aggregateRecords } from "./record-aggregate";
import { importRecords } from "./record-import";
import { seedRecords } from "./record-seed";
import {
  createRecords,
  deleteRecords,
  getRecord,
  listRecords,
  relatedRecords,
  searchRecords,
  updateRecords,
} from "./records";

const records = os.records.use(requireWorkspace);

export const recordRouter = {
  aggregate: records.aggregate.handler(({ context, input }) =>
    aggregateRecords(context.workspace, input),
  ),
  create: records.create.handler(({ context, input }) => createRecords(context.workspace, input)),
  delete: records.delete.handler(({ context, input }) => deleteRecords(context.workspace, input)),
  get: records.get.handler(({ context, input }) => getRecord(context.workspace, input)),
  import: records.import.handler(({ context, input }) => importRecords(context.workspace, input)),
  list: records.list.handler(({ context, input }) => listRecords(context.workspace, input)),
  related: records.related.handler(({ context, input }) =>
    relatedRecords(context.workspace, input),
  ),
  search: records.search.handler(({ context, input }) => searchRecords(context.workspace, input)),
  seed: records.seed.handler(({ context, input }) => seedRecords(context.workspace, input)),
  update: records.update.handler(({ context, input }) => updateRecords(context.workspace, input)),
};
