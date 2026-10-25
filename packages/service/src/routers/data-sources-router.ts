import {
  createDataSource,
  deleteDataSource,
  getDataSource,
  introspectDataSource,
  listDataSources,
  testDataSource,
  updateDataSource,
} from "../crm/data-sources";
import { importTables, syncDataSource } from "../crm/import";
import { os, requireWorkspace } from "../orpc";

// Connecting databases handles credentials: people only, never API keys.
const person = os.dataSources.use(requireWorkspace("session"));

export const dataSourcesRouter = {
  create: person.create.handler(({ context, input }) => createDataSource(context.workspace, input)),
  delete: person.delete.handler(({ context, input }) =>
    deleteDataSource(context.workspace, input.id),
  ),
  get: person.get.handler(({ context, input }) => getDataSource(context.workspace, input.id)),
  importTables: person.importTables.handler(({ context, input }) =>
    importTables(context.workspace, input),
  ),
  introspect: person.introspect.handler(({ context, input }) =>
    introspectDataSource(context.workspace, input.id),
  ),
  list: person.list.handler(({ context }) => listDataSources(context.workspace)),
  sync: person.sync.handler(({ context, input }) => syncDataSource(context.workspace, input.id)),
  test: person.test.handler(({ context, input }) => testDataSource(context.workspace, input)),
  update: person.update.handler(({ context, input }) => updateDataSource(context.workspace, input)),
};
