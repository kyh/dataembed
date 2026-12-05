import { os, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys.ts";

const apiKeys = os.apiKeys.use(requireWorkspace);

export const apiKeyRouter = {
  create: apiKeys.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.apiKeyCreate, { person: context.workspace.userId });

    return await createApiKey(context.workspace, input);
  }),
  list: apiKeys.list.handler(async ({ context }) => ({
    apiKeys: await listApiKeys(context.workspace),
  })),
  revoke: apiKeys.revoke.handler(async ({ context, input }) => ({
    apiKey: await revokeApiKey(context.workspace, input.key),
  })),
};
