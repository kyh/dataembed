import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  apiKeyRefInput,
  apiKeySchema,
  createApiKeyInput,
  createdApiKeySchema,
} from "./api-key-schema.ts";

export const apiKeyContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Creates a workspace API key for an external agent or script. It acts for this call's person, with their role; one made with a key or an app's grant is revoked with it, and with a key expires no later. The token is returned once and can't be read again: store it now.",
        summary: "Create an API key",
      }),
      access({
        callers: "agents",
        invalidates: ["apiKeys"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(createApiKeyInput)
    .output(createdApiKeySchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's API keys: name, prefix (never the token), scope, status (active; dead once its creator leaves; expired; revoked), creator, issuer (key, app or agent), and last use.",
        summary: "List API keys",
      }),
      access({
        callers: "agents",
        kind: "read",
        scope: "admin",
      }),
    )
    .output(z.object({ apiKeys: z.array(apiKeySchema) })),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an active API key at once, with every key issued through it; any other is returned as it is. Name it as api_keys_list shows it.",
        summary: "Revoke an API key",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["apiKeys"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(apiKeyRefInput)
    .output(z.object({ apiKey: apiKeySchema })),
};
