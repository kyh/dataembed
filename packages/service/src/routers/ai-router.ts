/** AI settings: the workspace's model provider, model and BYO key. People only. */
import { getAiSettings, testAiSettings, updateAiSettings } from "../ai/ai-settings";
import { os, requireWorkspace } from "../orpc";

const person = os.ai.use(requireWorkspace("session"));

export const aiRouter = {
  getSettings: person.getSettings.handler(async ({ context }) => ({
    settings: await getAiSettings(context.workspace.organizationId),
  })),
  testSettings: person.testSettings.handler(({ context, input }) =>
    testAiSettings(context.workspace, input),
  ),
  updateSettings: person.updateSettings.handler(async ({ context, input }) => ({
    settings: await updateAiSettings(context.workspace, input),
  })),
};
