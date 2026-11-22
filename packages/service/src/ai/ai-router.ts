import { os, requireWorkspace } from "../orpc";
import { gatewayCatalog, listAgentModels, setAgentModel } from "./models";
import { aiUsage } from "./usage";

const ai = os.ai.use(requireWorkspace);

export const aiRouter = {
  models: ai.models.handler(({ context }) => listAgentModels(context.workspace, gatewayCatalog)),
  setModel: ai.setModel.handler(({ context, input }) =>
    setAgentModel(context.workspace, input.model, gatewayCatalog),
  ),
  usage: ai.usage.handler(({ context }) => aiUsage(context.workspace)),
};
