/** AI settings: the workspace's model provider, model and BYO key. */
import { getAiSettings, setAiApiKey, testAiSettings, updateAiSettings } from "../ai/ai-settings";
import { os, requireWorkspace } from "../orpc";

const ai = os.ai.use(requireWorkspace);

export const aiRouter = {
  getSettings: ai.getSettings.handler(async ({ context }) => ({
    settings: await getAiSettings(context.workspace.organizationId),
  })),
  setApiKey: ai.setApiKey.handler(async ({ context, input }) => ({
    settings: await setAiApiKey(context.workspace, input),
  })),
  testSettings: ai.testSettings.handler(({ context, input }) =>
    testAiSettings(context.workspace, input),
  ),
  updateSettings: ai.updateSettings.handler(async ({ context, input }) => ({
    settings: await updateAiSettings(context.workspace, input),
  })),
};
