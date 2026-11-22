import { os, requireWorkspace } from "../orpc";
import { testConnectionDetails } from "../postgres/open";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import type { WorkspaceContext } from "../workspace/workspace-context";
import {
  connectDataSource,
  connectSample,
  disconnectDataSource,
  getDataSource,
  listDataSources,
  listSourceTables,
  routeOfDetails,
  setSourcePassword,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
  updateDataSource,
} from "./data-sources";

const dataSources = os.dataSources.use(requireWorkspace);

const takeConnectionAttempt = (workspace: WorkspaceContext) =>
  takeRateLimit(RATE_LIMITS.connection, workspace.userId);

export const dataSourceRouter = {
  connect: dataSources.connect.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await connectDataSource(context.workspace, input);
  }),
  connectSample: dataSources.connectSample.handler(async ({ context }) => {
    await takeRateLimit(RATE_LIMITS.sample, context.workspace.userId);

    return await connectSample(context.workspace);
  }),
  disconnect: dataSources.disconnect.handler(({ context, input }) =>
    disconnectDataSource(context.workspace, input.dataSource),
  ),
  get: dataSources.get.handler(({ context, input }) =>
    getDataSource(context.workspace, input.dataSource),
  ),
  list: dataSources.list.handler(({ context }) => listDataSources(context.workspace)),
  setPassword: dataSources.setPassword.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await setSourcePassword(context.workspace, input);
  }),
  sync: dataSources.sync.handler(({ context, input }) =>
    syncDataSourceRef(context.workspace, input.dataSource),
  ),
  tables: dataSources.tables.handler(({ context, input }) =>
    listSourceTables(context.workspace, input.dataSource),
  ),
  test: dataSources.test.handler(({ context, input }) =>
    testDataSource(context.workspace, input.dataSource),
  ),
  testConnection: dataSources.testConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await testConnectionDetails(input, await routeOfDetails(context.workspace, input));
  }),
  update: dataSources.update.handler(({ context, input }) =>
    updateDataSource(context.workspace, input),
  ),
  updateConnection: dataSources.updateConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await updateConnection(context.workspace, input);
  }),
};
