import { getWorkspaceSummary } from "../crm/workspace";
import { os, requireWorkspace } from "../orpc";

const anyPrincipal = os.workspace.use(requireWorkspace("any"));

export const workspaceRouter = {
  get: anyPrincipal.get.handler(({ context }) => getWorkspaceSummary(context.workspace)),
};
