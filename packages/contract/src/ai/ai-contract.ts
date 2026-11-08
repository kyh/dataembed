import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { access } from "../access";
import { workspaceBase } from "../base";
import type { ApiKey } from "./ai-schema";
import { apiKeyRefInput, createApiKeyInput } from "./ai-schema";

export const apiKeyContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Creates a workspace API key for an external agent or script. It acts for the person this call is for, with their role, and gets a scope no higher than theirs (read, write, or admin for owners and admins; made by an agent, no higher than its own credential's, and it expires no later than that credential and is revoked with it). The token is returned once.",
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
    .output(type<{ apiKey: ApiKey; token: string }>()),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's API keys: name, prefix (never the token), scope, who made each, the key or app that issued it, expiry and last use.",
        summary: "List API keys",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "admin",
      }),
    )
    .output(type<{ apiKeys: ApiKey[] }>()),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an API key at once, with every key issued through it. Name it by its name as api_keys_list shows it.",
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
    .output(type<{ apiKey: ApiKey }>()),
};
