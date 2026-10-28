import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { PeopleAccess } from "../access";
import { access } from "../access";
import { protectedBase } from "../base";
import type { AgentThread, AgentToken, AiSettings, ApiKey } from "./ai-schema";
import {
  apiKeyRefInput,
  createApiKeyInput,
  renameThreadInput,
  setAiApiKeyInput,
  startThreadInput,
  testAiSettingsInput,
  threadIdInput,
  updateAiSettingsInput,
} from "./ai-schema";

export const aiContract = {
  getSettings: protectedBase
    .meta(
      openapi({
        description:
          "The workspace's model provider and model, whether its own key is stored (never the key), and whether AI is ready.",
        summary: "Get AI settings",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", role: "member", scope: null }),
    )
    .input(z.object({}))
    .output(type<{ settings: AiSettings }>()),

  setApiKey: protectedBase
    .meta(
      openapi({
        description:
          "Stores the workspace's own Anthropic or OpenAI key with the provider and model it serves, after one tiny test call with that model (nothing is stored when it fails); null clears the stored key. The key is never returned. A key typed in a conversation passes through it: offer Settings → AI & agents too.",
        summary: "Set the AI provider key",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(setAiApiKeyInput)
    .output(type<{ settings: AiSettings }>()),

  testSettings: protectedBase
    .meta(
      openapi({
        description:
          "Makes one tiny model call with the stored settings and key (or another provider or model given, with the stored key), and says whether it worked. Nothing is saved.",
        summary: "Test AI settings",
      }),
      access({
        callers: "agents",
        kind: "read",
        openWorld: true,
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(testAiSettingsInput)
    .output(type<{ message: string; ok: boolean }>()),

  updateSettings: protectedBase
    .meta(
      openapi({
        description:
          "Chooses the model provider (AI Gateway, or Anthropic or OpenAI with the workspace's own key) and the model. Switching provider drops the stored key: set one with ai_set_api_key.",
        summary: "Update AI settings",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(updateAiSettingsInput)
    .output(type<{ settings: AiSettings }>()),
};

export const apiKeyContract = {
  create: protectedBase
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

  list: protectedBase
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

  revoke: protectedBase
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

/** The copilot's chat threads belong to the person in the copilot panel. */
const threads = (kind: PeopleAccess["kind"]): PeopleAccess => ({
  callers: "people",
  kind,
  reason:
    "These are the copilot's own chat threads: an MCP client keeps its own conversations, and the copilot doesn't manage the thread it runs in. People open, rename and delete them in the copilot panel.",
  role: "member",
  scope: null,
});

export const agentContract = {
  deleteThread: protectedBase
    .meta(openapi({ summary: "Delete a copilot thread" }), access(threads("write")))
    .input(threadIdInput)
    .output(type<{ deleted: boolean }>()),

  listThreads: protectedBase
    .meta(openapi({ summary: "List your copilot threads" }), access(threads("read")))
    .input(z.object({}))
    .output(type<{ threads: AgentThread[] }>()),

  renameThread: protectedBase
    .meta(openapi({ summary: "Rename a copilot thread" }), access(threads("write")))
    .input(renameThreadInput)
    .output(type<{ thread: AgentThread }>()),

  startThread: protectedBase
    .meta(
      openapi({
        description:
          "Starts a copilot conversation: creates the thread and its agent session with the first message, and returns a token for streaming it.",
        summary: "Start a copilot thread",
      }),
      access(threads("write")),
    )
    .input(startThreadInput)
    .output(type<AgentToken>()),

  token: protectedBase
    .meta(
      openapi({
        description: "Mints a short-lived token for streaming and continuing one of your threads.",
        summary: "Get a thread token",
      }),
      // Signs a token for a thread the person already has: nothing they changed, so a stale tab's
      // refused refresh lost no change.
      access({
        callers: "people",
        kind: "read",
        reason:
          "It mints the copilot's stream token, which acts with every scope: for any other credential that would be a way to widen its own access. The copilot panel gets it for the signed-in person.",
        role: "member",
        scope: null,
      }),
    )
    .input(threadIdInput)
    .output(type<AgentToken>()),
};
