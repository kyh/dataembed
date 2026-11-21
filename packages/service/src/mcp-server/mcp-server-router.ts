import {
  checkMcpServer,
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  updateMcpServer,
} from "./mcp-servers";
import { os, requireWorkspace } from "../orpc";

const servers = os.mcpServers.use(requireWorkspace);

export const mcpServersRouter = {
  check: servers.check.handler(async ({ context, input }) => ({
    check: await checkMcpServer(context.workspace, input.server),
  })),
  create: servers.create.handler(({ context, input }) => createMcpServer(context.workspace, input)),
  delete: servers.delete.handler(async ({ context, input }) => ({
    deleted: await deleteMcpServer(context.workspace, input.server),
  })),
  list: servers.list.handler(async ({ context }) => ({
    servers: await listMcpServers(context.workspace),
  })),
  update: servers.update.handler(({ context, input }) => updateMcpServer(context.workspace, input)),
};
