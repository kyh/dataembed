import { z } from "zod";

import { agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import {
  apiKeyRefInput,
  apiKeySchema,
  createApiKeyInput,
  createdApiKeySchema,
} from "./api-key-schema.ts";

export const apiKeyContract = {
  create: workspaceProcedure({
    summary: "Create an API key",
    description:
      "Creates a workspace API key for an external agent or script. It acts for this call's person, with their role; one made with a key or an app's grant is revoked with it, and with a key expires no later. The token is returned once and can't be read again: store it now.",
    access: agentWrite("admin", ["apiKeys"], { irreversible: true }),
  })
    .input(createApiKeyInput)
    .output(createdApiKeySchema),

  list: workspaceProcedure({
    summary: "List API keys",
    description:
      "The workspace's API keys: name, prefix (never the token), scope, status (active; dead once its creator leaves; expired; revoked), creator, issuer (key, app or agent), and last use.",
    access: {
      callers: "agents",
      kind: "read",
      scope: "admin",
    },
  }).output(z.object({ apiKeys: z.array(apiKeySchema) })),

  revoke: workspaceProcedure({
    summary: "Revoke an API key",
    description:
      "Revokes an active API key at once, with every key issued through it; any other is returned as it is. Name it as api_keys_list shows it.",
    access: agentWrite("admin", ["apiKeys"], {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(apiKeyRefInput)
    .output(z.object({ apiKey: apiKeySchema })),
};
