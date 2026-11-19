import { createApiKey, listApiKeys, revokeApiKey } from "../api-keys/api-keys";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";

const apiKeys = os.apiKeys.use(requireWorkspace);

export const apiKeysRouter = {
  create: apiKeys.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.apiKeyCreate, context.workspace.userId);

    return await createApiKey(context.workspace, input);
  }),
  list: apiKeys.list.handler(async ({ context }) => ({
    apiKeys: await listApiKeys(context.workspace),
  })),
  revoke: apiKeys.revoke.handler(async ({ context, input }) => ({
    apiKey: await revokeApiKey(context.workspace, input.key),
  })),
};
