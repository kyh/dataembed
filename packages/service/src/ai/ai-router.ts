import { os, requireWorkspace } from "../orpc.ts";
import { gatewayCatalog, listAgentModels, setAgentModel } from "./models.ts";
import { aiUsage } from "./usage.ts";

const ai = os.ai.use(requireWorkspace);

export const aiRouter = {
  models: ai.models.handler(
    async ({ context }) => await listAgentModels(context.workspace, gatewayCatalog),
  ),
  setModel: ai.setModel.handler(
    async ({ context, input }) =>
      await setAgentModel(context.workspace, input.model, gatewayCatalog),
  ),
  usage: ai.usage.handler(async ({ context }) => await aiUsage(context.workspace)),
};
