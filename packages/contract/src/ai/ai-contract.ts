import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { AgentThread, AgentToken, AiSettings, ApiKey } from "./ai-schema";
import {
  apiKeyIdInput,
  createApiKeyInput,
  renameThreadInput,
  startThreadInput,
  testAiSettingsInput,
  threadIdInput,
  updateAiSettingsInput,
} from "./ai-schema";

export const aiContract = {
  getSettings: protectedBase
    .meta(openapi({ summary: "Get AI settings" }))
    .output(type<{ settings: AiSettings }>()),

  testSettings: protectedBase
    .meta(
      openapi({
        description:
          "Makes one tiny model call with the workspace's AI settings, or with the unsaved settings given (nothing is saved).",
        summary: "Test AI settings",
      }),
    )
    .input(testAiSettingsInput.optional())
    .output(type<{ message: string; ok: boolean }>()),

  updateSettings: protectedBase
    .meta(
      openapi({
        description:
          "Chooses the model provider (AI Gateway or your own Anthropic/OpenAI key) and model. Keys are write-only.",
        summary: "Update AI settings",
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
          "Creates a workspace API key for an external agent or script. The token is returned once.",
        summary: "Create an API key",
      }),
    )
    .input(createApiKeyInput)
    .output(type<{ apiKey: ApiKey; token: string }>()),

  list: protectedBase
    .meta(openapi({ summary: "List API keys" }))
    .output(type<{ apiKeys: ApiKey[] }>()),

  revoke: protectedBase
    .meta(openapi({ summary: "Revoke an API key" }))
    .input(apiKeyIdInput)
    .output(type<{ apiKey: ApiKey }>()),
};

export const agentContract = {
  deleteThread: protectedBase
    .meta(openapi({ summary: "Delete a copilot thread" }))
    .input(threadIdInput)
    .output(type<{ deleted: boolean }>()),

  listThreads: protectedBase
    .meta(openapi({ summary: "List your copilot threads" }))
    .output(type<{ threads: AgentThread[] }>()),

  renameThread: protectedBase
    .meta(openapi({ summary: "Rename a copilot thread" }))
    .input(renameThreadInput)
    .output(type<{ thread: AgentThread }>()),

  startThread: protectedBase
    .meta(
      openapi({
        description:
          "Starts a copilot conversation: creates the thread and its agent session with the first message, and returns a token for streaming it.",
        summary: "Start a copilot thread",
      }),
    )
    .input(startThreadInput)
    .output(type<AgentToken>()),

  token: protectedBase
    .meta(
      openapi({
        description: "Mints a short-lived token for streaming and continuing one of your threads.",
        summary: "Get a thread token",
      }),
    )
    .input(threadIdInput)
    .output(type<AgentToken>()),
};
