import {
  createDataSource,
  deleteDataSource,
  getDataSource,
  introspectDataSource,
  listDataSources,
  testDataSource,
  updateConnection,
  updateDataSource,
} from "../crm/data-sources";
import { importTables, syncDataSource } from "../crm/import";
import { testConnection } from "../crm/sources";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";

const dataSources = os.dataSources.use(requireWorkspace);

/** Connecting to the host an input names counts against the person's connection limit. */
const takeConnectionAttempt = (workspace: WorkspaceContext) =>
  takeRateLimit(RATE_LIMITS.connection, actingPersonId(workspace));

export const dataSourcesRouter = {
  create: dataSources.create.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);
    return await createDataSource(context.workspace, input);
  }),
  delete: dataSources.delete.handler(({ context, input }) =>
    deleteDataSource(context.workspace, input.dataSource),
  ),
  get: dataSources.get.handler(({ context, input }) =>
    getDataSource(context.workspace, input.dataSource),
  ),
  importTables: dataSources.importTables.handler(({ context, input }) =>
    importTables(context.workspace, input),
  ),
  introspect: dataSources.introspect.handler(({ context, input }) =>
    introspectDataSource(context.workspace, input),
  ),
  list: dataSources.list.handler(({ context }) => listDataSources(context.workspace)),
  sync: dataSources.sync.handler(({ context, input }) =>
    syncDataSource(context.workspace, input.dataSource),
  ),
  test: dataSources.test.handler(({ context, input }) =>
    testDataSource(context.workspace, input.dataSource),
  ),
  testConnection: dataSources.testConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);
    return await testConnection(input);
  }),
  update: dataSources.update.handler(({ context, input }) =>
    updateDataSource(context.workspace, input),
  ),
  updateConnection: dataSources.updateConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);
    return await updateConnection(context.workspace, input);
  }),
};
