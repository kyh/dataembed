import { deploymentAgentRuntime } from "../agent/runtime";
import { jobStarter } from "../job/jobs";
import { os, requireWorkspace } from "../orpc";
import { listPluginActions, runPluginAction } from "../plugin/plugins";

const actions = os.actions.use(requireWorkspace);

export const actionRouter = {
  list: actions.list.handler(async ({ context, input }) => ({
    actions: await listPluginActions(context.workspace, input),
  })),
  run: actions.run.handler(
    async ({ context, input }) =>
      await runPluginAction(
        context.workspace,
        input,
        jobStarter(deploymentAgentRuntime(), context.workspace),
      ),
  ),
};
