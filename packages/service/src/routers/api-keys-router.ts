/** Workspace API keys for external agents and scripts. */
import { createApiKey, listApiKeys, revokeApiKey } from "../api-keys/api-keys";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { actingPersonId } from "../workspace/workspace-context";

const apiKeys = os.apiKeys.use(requireWorkspace);

export const apiKeysRouter = {
  create: apiKeys.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.apiKeyCreate, actingPersonId(context.workspace));
    return await createApiKey(context.workspace, input);
  }),
  list: apiKeys.list.handler(async ({ context }) => ({
    apiKeys: await listApiKeys(context.workspace),
  })),
  revoke: apiKeys.revoke.handler(async ({ context, input }) => ({
    apiKey: await revokeApiKey(context.workspace, input.key),
  })),
};
