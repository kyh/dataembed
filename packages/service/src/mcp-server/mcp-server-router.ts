import { os, requireWorkspace } from "../orpc.ts";
import {
  checkMcpServer,
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  updateMcpServer,
} from "./mcp-servers.ts";

const servers = os.mcpServers.use(requireWorkspace);

export const mcpServerRouter = {
  check: servers.check.handler(async ({ context, input }) => ({
    check: await checkMcpServer(context.workspace, input.mcpServer),
  })),
  create: servers.create.handler(
    async ({ context, input }) => await createMcpServer(context.workspace, input),
  ),
  delete: servers.delete.handler(async ({ context, input }) => ({
    deleted: await deleteMcpServer(context.workspace, input.mcpServer),
  })),
  list: servers.list.handler(async ({ context }) => ({
    servers: await listMcpServers(context.workspace),
  })),
  update: servers.update.handler(
    async ({ context, input }) => await updateMcpServer(context.workspace, input),
  ),
};
