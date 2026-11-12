import { gatewayCatalog, listAgentModels, setAgentModel } from "../agent/models";
import { os, requireWorkspace } from "../orpc";

const ai = os.ai.use(requireWorkspace);

export const aiRouter = {
  models: ai.models.handler(({ context }) => listAgentModels(context.workspace, gatewayCatalog)),
  setModel: ai.setModel.handler(({ context, input }) =>
    setAgentModel(context.workspace, input.model, gatewayCatalog),
  ),
};
