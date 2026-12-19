import { os, requireWorkspace } from "../orpc.ts";
import { testConnectionDetails } from "../postgres/open.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import {
  connectDataSource,
  connectDemo,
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
} from "./data-sources.ts";

const dataSources = os.dataSources.use(requireWorkspace);

const takeConnectionAttempt = async (workspace: WorkspaceContext) => {
  await takeRateLimit(RATE_LIMITS.connection, { person: workspace.userId });
};

export const dataSourceRouter = {
  connect: dataSources.connect.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await connectDataSource(context.workspace, input);
  }),
  connectDemo: dataSources.connectDemo.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.demo, { person: context.workspace.userId });

    return await connectDemo(context.workspace, input.demo);
  }),
  disconnect: dataSources.disconnect.handler(
    async ({ context, input }) => await disconnectDataSource(context.workspace, input.dataSource),
  ),
  get: dataSources.get.handler(
    async ({ context, input }) => await getDataSource(context.workspace, input.dataSource),
  ),
  list: dataSources.list.handler(async ({ context }) => await listDataSources(context.workspace)),
  setPassword: dataSources.setPassword.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await setSourcePassword(context.workspace, input);
  }),
  sync: dataSources.sync.handler(
    async ({ context, input }) => await syncDataSourceRef(context.workspace, input.dataSource),
  ),
  tables: dataSources.tables.handler(
    async ({ context, input }) => await listSourceTables(context.workspace, input.dataSource),
  ),
  test: dataSources.test.handler(
    async ({ context, input }) => await testDataSource(context.workspace, input.dataSource),
  ),
  testConnection: dataSources.testConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await testConnectionDetails(input, await routeOfDetails(context.workspace, input));
  }),
  update: dataSources.update.handler(
    async ({ context, input }) => await updateDataSource(context.workspace, input),
  ),
  updateConnection: dataSources.updateConnection.handler(async ({ context, input }) => {
    await takeConnectionAttempt(context.workspace);

    return await updateConnection(context.workspace, input);
  }),
};
