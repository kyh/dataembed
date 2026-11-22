import type { OneShotAiFeature } from "@repo/contract/ai/ai-schema";
import { db } from "@repo/db/drizzle-client";
import { aiSpend } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import type { LanguageModel, LanguageModelUsage, ProviderMetadata } from "ai";
import { gateway, generateText } from "ai";
import { z } from "zod";

import { preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import {
  AGENT_UNAVAILABLE_MESSAGE,
  agentMockModelOn,
  gatewayReachable,
} from "../agent/availability";
import { loadPluginAvailability } from "../plugin/availability";
import type { ModelCatalog } from "./models";
import { AGENT_MODEL, chosenModel, gatewayCatalog } from "./models";

/**
 * Where one-shot calls get their model and its prices: the AI Gateway on a deployment, eve's mock
 * model on `next dev` with `AGENT_MOCK_MODEL`, and a deterministic model a test builds.
 */
export interface OneShotRuntime {
  catalog: ModelCatalog;
  model: (id: string, feature: OneShotAiFeature) => LanguageModel;
}

const mockRuntime = async () => {
  const [{ mockModel }, { mockOneShotReply }] = await Promise.all([
    import("eve/evals"),
    import("./mock-one-shot"),
  ]);

  return {
    catalog: () => Promise.resolve(null),
    model: (_id, feature) =>
      mockModel(({ lastUserMessage }) => mockOneShotReply(feature, lastUserMessage ?? "")),
  } satisfies OneShotRuntime;
};

/** The deployment's one-shot model calls, or null where AI isn't set up. */
export const deploymentOneShotRuntime = async () => {
  if (agentMockModelOn()) {
    return await mockRuntime();
  }

  return gatewayReachable()
    ? ({ catalog: gatewayCatalog, model: (id) => gateway(id) } satisfies OneShotRuntime)
    : null;
};

const QUICK_MODELS_FIRST_TO_LAST = [
  "anthropic/claude-haiku-4.5",
  "google/gemini-3.8-flash",
] as const;

const STRONG_FALLBACK = "openai/gpt-6.1-sol";

/** A model the gateway tries in order: the first, then the rest when one fails. */
interface ModelChoice {
  fallbacks: readonly string[];
  id: string;
}

/** Completion answers while the person waits at the caret: a small, quick model. */
export const quickModel = () => {
  const [id, ...fallbacks] = QUICK_MODELS_FIRST_TO_LAST;

  return { fallbacks, id } satisfies ModelChoice;
};

/** What edits and filters run on: the workspace's agent model, or the agents' default. */
export const workspaceStrongModel = async (organizationId: string) => {
  const id = (await chosenModel(organizationId)) ?? AGENT_MODEL;

  return {
    fallbacks: [AGENT_MODEL, STRONG_FALLBACK].filter((fallback) => fallback !== id).slice(0, 1),
    id,
  } satisfies ModelChoice;
};

/** A one-shot call is AI the copilot plugin brings: refused while it's off, as a session would be. */
export const requireOneShotRuntime = async (
  runtime: OneShotRuntime | null,
  workspace: WorkspaceContext,
) => {
  if (runtime === null) {
    throw preconditionFailed(AGENT_UNAVAILABLE_MESSAGE);
  }

  const availability = await loadPluginAvailability(workspace.organizationId);
  const refusal = availability.refusal("copilot");

  if (refusal !== null) {
    throw preconditionFailed(refusal);
  }

  return runtime;
};

const gatewayCostSchema = z.object({
  gateway: z.object({ cost: z.coerce.number().nonnegative() }),
});

const CENTS_PER_DOLLAR = 100;
const TOKENS_PER_MILLION = 1_000_000;
const CENT_DECIMALS = 4;

/**
 * What a call cost in cents: what the gateway reports it charged, else the model's listed price
 * per million tokens times the tokens it counted; null when neither says.
 */
export const callCostCents = ({
  pricing,
  providerMetadata,
  usage,
}: {
  pricing: { input: number; output: number } | null;
  providerMetadata: ProviderMetadata | undefined;
  usage: LanguageModelUsage;
}) => {
  const reported = gatewayCostSchema.safeParse(providerMetadata);

  if (reported.success && Number.isFinite(reported.data.gateway.cost)) {
    return reported.data.gateway.cost * CENTS_PER_DOLLAR;
  }

  if (pricing === null) {
    return null;
  }

  const dollars =
    ((usage.inputTokens ?? 0) * pricing.input + (usage.outputTokens ?? 0) * pricing.output) /
    TOKENS_PER_MILLION;

  return dollars * CENTS_PER_DOLLAR;
};

const pricingOf = async (catalog: ModelCatalog, ids: readonly string[]) => {
  const served = await catalog().catch(() => null);

  return ids.map((id) => served?.find((model) => model.id === id)?.pricing).find(Boolean) ?? null;
};

const recordSpend = async (
  workspace: WorkspaceContext,
  feature: OneShotAiFeature,
  cents: number | null,
) => {
  const rounded = cents === null ? 0 : Number(cents.toFixed(CENT_DECIMALS));

  if (cents === null) {
    console.error(`[ai] a ${feature} call's cost wasn't reported or priced`);
  }

  if (rounded > 0) {
    await db
      .insert(aiSpend)
      .values({ cents: rounded, feature, organizationId: workspace.organizationId });
  }
};

/** One model call: its instructions, the request, and what it may spend in tokens. */
export interface OneShotCall {
  feature: OneShotAiFeature;
  instructions: string;
  maxOutputTokens: number;
  model: ModelChoice;
  prompt: string;
  signal?: AbortSignal;
  stopSequences?: string[];
  temperature?: number;
}

const answered = async (
  runtime: OneShotRuntime,
  workspace: WorkspaceContext,
  call: OneShotCall,
) => {
  try {
    return await generateText({
      abortSignal: call.signal,
      instructions: call.instructions,
      maxOutputTokens: call.maxOutputTokens,
      model: runtime.model(call.model.id, call.feature),
      prompt: call.prompt,
      providerOptions: {
        gateway: {
          models: [...call.model.fallbacks],
          tags: [call.feature],
          user: workspace.userId,
        },
      },
      stopSequences: call.stopSequences,
      temperature: call.temperature,
    });
  } catch (error) {
    if (call.signal?.aborted) {
      throw error;
    }

    console.error(`[ai] a ${call.feature} call failed`, error);
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      cause: error,
      message: "The AI didn't answer. Try again in a moment.",
    });
  }
};

/**
 * One model call with no tools and no session, metered in `ai_spend` under its feature once it
 * answers: an editor's assist, where an agent session would only add a loop it never runs.
 */
export const callModelOnce = async (
  runtime: OneShotRuntime,
  workspace: WorkspaceContext,
  call: OneShotCall,
) => {
  const result = await answered(runtime, workspace, call);

  const pricing = await pricingOf(runtime.catalog, [result.response.modelId, call.model.id]);

  await recordSpend(
    workspace,
    call.feature,
    callCostCents({ pricing, providerMetadata: result.providerMetadata, usage: result.usage }),
  );

  return result.text;
};
