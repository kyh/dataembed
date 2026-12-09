import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";

import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { jobStarter } from "../job/jobs.ts";
import { os, requireWorkspace } from "../orpc.ts";
import { listPluginActions, runPluginAction } from "../plugin/plugins.ts";
import { runWorkspaceAction } from "../plugin/workspace-actions.ts";

const actions = os.actions.use(requireWorkspace);

export const actionRouter = {
  list: actions.list.handler(async ({ context, input }) => ({
    actions: await listPluginActions(context.workspace, input),
  })),
  run: actions.run.handler(async ({ context, input }) =>
    isWorkspacePluginId(input.pluginId)
      ? await runWorkspaceAction(context, context.workspace, input)
      : await runPluginAction(
          context.workspace,
          input,
          jobStarter(deploymentAgentRuntime(), context.workspace),
        ),
  ),
};
