import { os, requireWorkspace } from "../orpc.ts";
import { aggregateRecords } from "./record-aggregate.ts";
import { importRecords } from "./record-import.ts";
import { getRecord, listRecords } from "./record-reads.ts";
import { searchRecords } from "./record-search.ts";
import { seedRecords } from "./record-seed.ts";
import { createRecords, deleteRecords, updateRecords } from "./record-writes.ts";
import { relatedRecords } from "./related-records.ts";

const records = os.records.use(requireWorkspace);

export const recordRouter = {
  aggregate: records.aggregate.handler(
    async ({ context, input }) => await aggregateRecords(context.workspace, input),
  ),
  create: records.create.handler(
    async ({ context, input }) => await createRecords(context.workspace, input),
  ),
  delete: records.delete.handler(
    async ({ context, input }) => await deleteRecords(context.workspace, input),
  ),
  get: records.get.handler(async ({ context, input }) => await getRecord(context.workspace, input)),
  import: records.import.handler(
    async ({ context, input }) => await importRecords(context.workspace, input),
  ),
  list: records.list.handler(
    async ({ context, input }) => await listRecords(context.workspace, input),
  ),
  related: records.related.handler(
    async ({ context, input }) => await relatedRecords(context.workspace, input),
  ),
  search: records.search.handler(
    async ({ context, input }) => await searchRecords(context.workspace, input),
  ),
  seed: records.seed.handler(
    async ({ context, input }) => await seedRecords(context.workspace, input),
  ),
  update: records.update.handler(
    async ({ context, input }) => await updateRecords(context.workspace, input),
  ),
};
