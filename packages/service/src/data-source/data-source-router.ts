import {
  createDataSource,
  createSample,
  deleteDataSource,
  getDataSource,
  listDataSources,
  routeOfDetails,
  saveSourcePassword,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
  updateDataSource,
} from "./data-sources";
import { getTableCopy, planTableCopy, startTableCopy } from "./table-copies";
import { testConnectionDetails } from "../postgres/open";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import type { WorkspaceContext } from "../workspace/workspace-context";

const dataSources = os.dataSources.use(requireWorkspace);

const takeConnectionAttempt = (workspace: WorkspaceContext) =>
  takeRateLimit(RATE_LIMITS.connection, workspace.userId);

export const dataSourcesRouter = {
  copyStatus: dataSources.copyStatus.handler(({ context, input }) =>
    getTableCopy(context.workspace, input.copy),
  ),
  copyTables: dataSources.copyTables.handler(({ context, input }) =>
    startTableCopy(context.workspace, input),
  ),
  create: dataSources.create.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await createDataSource(context.workspace, input);
  }),
  createSample: dataSources.createSample.handler(async ({ context }) => {
    await takeRateLimit(RATE_LIMITS.sample, context.workspace.userId);

    return await createSample(context.workspace);
  }),
  delete: dataSources.delete.handler(({ context, input }) =>
    deleteDataSource(context.workspace, input.dataSource),
  ),
  get: dataSources.get.handler(({ context, input }) =>
    getDataSource(context.workspace, input.dataSource),
  ),
  list: dataSources.list.handler(({ context }) => listDataSources(context.workspace)),
  planCopy: dataSources.planCopy.handler(({ context, input }) =>
    planTableCopy(context.workspace, input),
  ),
  savePassword: dataSources.savePassword.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await saveSourcePassword(context.workspace, input);
  }),
  sync: dataSources.sync.handler(({ context, input }) =>
    syncDataSourceRef(context.workspace, input.dataSource),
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
