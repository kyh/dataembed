/** Workspace API keys for external agents and scripts. Managing keys: people only. */
import { createApiKey, listApiKeys, revokeApiKey } from "../api-keys/api-keys";
import { os, requireWorkspace } from "../orpc";

const person = os.apiKeys.use(requireWorkspace("session"));

export const apiKeysRouter = {
  create: person.create.handler(({ context, input }) => createApiKey(context.workspace, input)),
  list: person.list.handler(async ({ context }) => ({
    apiKeys: await listApiKeys(context.workspace),
  })),
  revoke: person.revoke.handler(async ({ context, input }) => ({
    apiKey: await revokeApiKey(context.workspace, input.id),
  })),
};
