import {
  createDataSource,
  createSample,
  deleteDataSource,
  getDataSource,
  listDataSources,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
  updateDataSource,
} from "../crm/data-sources";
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
  createSample: dataSources.createSample.handler(async ({ context }) => {
    await takeRateLimit(RATE_LIMITS.sample, actingPersonId(context.workspace));
    return await createSample(context.workspace);
  }),
  delete: dataSources.delete.handler(({ context, input }) =>
    deleteDataSource(context.workspace, input.dataSource),
  ),
  get: dataSources.get.handler(({ context, input }) =>
    getDataSource(context.workspace, input.dataSource),
  ),
  list: dataSources.list.handler(({ context }) => listDataSources(context.workspace)),
  sync: dataSources.sync.handler(({ context, input }) =>
    syncDataSourceRef(context.workspace, input.dataSource),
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
