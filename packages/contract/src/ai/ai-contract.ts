import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import type { ApiKey } from "./ai-schema";
import { apiKeyRefInput, createApiKeyInput } from "./ai-schema";

export const apiKeyContract = {
  create: oc
    .meta(
      openapi({
        description:
          "Creates a workspace API key for an external agent or script. It acts for the person this call is for, with their role, and gets only scopes they may grant (and, made by an agent, only scopes its own credential holds; it expires no later than that credential and is revoked with it). The token is returned once.",
        summary: "Create an API key",
      }),
      access({ callers: "agents", kind: "write", role: "admin", scope: "credentials:manage" }),
    )
    .input(createApiKeyInput)
    .output(type<{ apiKey: ApiKey; token: string }>()),

  list: oc
    .meta(
      openapi({
        description:
          "The workspace's API keys: name, prefix (never the token), scopes, who made each, the key or app that issued it, expiry and last use.",
        summary: "List API keys",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(z.object({}))
    .output(type<{ apiKeys: ApiKey[] }>()),

  revoke: oc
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
        kind: "write",
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(apiKeyRefInput)
    .output(type<{ apiKey: ApiKey }>()),
};
