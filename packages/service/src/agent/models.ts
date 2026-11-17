// The model a workspace's agents run on: one its admins chose from the AI Gateway's, or the
// deployment's default. The agent reads it on every model call (`apps/web/agent/agent.ts`), so a
// change reaches sessions already at work from their next step.
import type { AgentModel, AgentModelChoice, AgentModels } from "@repo/contract/ai/ai-schema";
import { ORPCError } from "@orpc/server";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSettings } from "@repo/db/drizzle-schema";
import { LRUCache } from "lru-cache";
import { z } from "zod";

import { badRequest, preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AGENT_UNAVAILABLE_MESSAGE, gatewayReachable } from "./availability";

/** What agents run when their workspace chose none. */
export const AGENT_MODEL = "anthropic/claude-opus-5.5";

/** A model agents can run on, and the context window eve compacts against. */
type ServedModel = AgentModel & { contextWindowTokens: number };

/** The models agents could run on, or null on a deployment without the gateway; tests pass their own. */
export type ModelCatalog = () => Promise<readonly ServedModel[] | null>;

// The gateway's public listing: the AI SDK's (`gateway.getAvailableModels()`) leaves out each
// model's context window, which eve needs (`workspaceModel`).
const GATEWAY_MODELS_URL = "https://ai-gateway.vercel.sh/v1/models";
const LISTING_TIMEOUT_MS = 10_000;
const LISTING_TTL_MS = 5 * 60 * 1000;

const listingSchema = z.object({
  data: z.array(
    z.object({
      context_window: z.number().int().positive().optional(),
      id: z.string(),
      name: z.string(),
      pricing: z.object({ input: z.string(), output: z.string() }).nullish(),
      type: z.string(),
    }),
  ),
});

const TOKENS_PER_MILLION = 1_000_000;

// eve's rule for the native `web_search` (`apps/web/agent/tools/web_search.ts`), which it doesn't
// export: these vendors' own search, Gemini's from Gemini 3 on.
const NATIVE_SEARCH_VENDORS = new Set(["anthropic", "google", "openai"]);
const PRE_GEMINI_3 =
  /(?:^|\/)gemini-(?:[12](?:[.-]|$)|pro(?:-vision)?$|robotics-er-1\.5(?:[.-]|$))/iu;

export const searchesNatively = (id: string) => {
  const [vendor = ""] = id.split("/");
  return NATIVE_SEARCH_VENDORS.has(vendor) && !(vendor === "google" && PRE_GEMINI_3.test(id));
};

const perMillion = (perToken: string) => Number((Number(perToken) * TOKENS_PER_MILLION).toFixed(4));

const pricingOf = (pricing: { input: string; output: string } | null | undefined) => {
  if (!pricing) {
    return null;
  }
  const input = perMillion(pricing.input);
  const output = perMillion(pricing.output);
  return Number.isFinite(input) && Number.isFinite(output) ? { input, output } : null;
};

/** A language model without a context window can't run: eve would fail its every turn. */
const servedModels = async (): Promise<readonly ServedModel[]> => {
  const response = await fetch(GATEWAY_MODELS_URL, {
    signal: AbortSignal.timeout(LISTING_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The AI Gateway's listing answered ${response.status}.`);
  }
  const { data } = listingSchema.parse(await response.json());
  return data
    .flatMap(({ context_window: contextWindowTokens, id, name, pricing, type }) =>
      type === "language" && contextWindowTokens !== undefined
        ? [
            {
              contextWindowTokens,
              id,
              name,
              pricing: pricingOf(pricing),
              searches: searchesNatively(id),
            },
          ]
        : [],
    )
    .toSorted((a, b) => a.id.localeCompare(b.id));
};

/** Every model call reads it, so it's kept five minutes, and kept past a refresh that fails. */
const listing = new LRUCache<"models", readonly ServedModel[]>({
  allowStaleOnFetchRejection: true,
  fetchMethod: servedModels,
  max: 1,
  ttl: LISTING_TTL_MS,
});

export const gatewayCatalog: ModelCatalog = async () => {
  if (!gatewayReachable()) {
    return null;
  }
  try {
    return await listing.forceFetch("models");
  } catch (error) {
    console.error("[agent] the AI Gateway didn't list its models", error);
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      cause: error,
      message: "The AI Gateway didn't list its models. Try again in a moment.",
    });
  }
};

const chosenModel = async (organizationId: string) => {
  const [row] = await db
    .select({ model: aiSettings.model })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, organizationId));
  return row?.model ?? null;
};

/**
 * eve reads a model's context window only from the catalog its build recorded, which lacks a model
 * the gateway published since and every `-batch` one, and fails every turn on such a model: so a
 * chosen model brings the gateway's window. One the listing can't say leaves it to eve.
 */
export const workspaceModel = async (
  organizationId: string,
  catalog: ModelCatalog = gatewayCatalog,
) => {
  const model = await chosenModel(organizationId);
  if (model === null) {
    return AGENT_MODEL;
  }
  const served = await catalog().catch(() => null);
  const window = served?.find(({ id }) => id === model)?.contextWindowTokens;
  return window === undefined ? model : { model, modelContextWindowTokens: window };
};

const choiceOf = (model: string | null): AgentModelChoice => ({ defaultModel: AGENT_MODEL, model });

/** Without the gateway it lists none and says why, as a state of the deployment, not a failure. */
export const listAgentModels = async (
  workspace: WorkspaceContext,
  catalog: ModelCatalog,
): Promise<AgentModels> => {
  const [models, model] = await Promise.all([catalog(), chosenModel(workspace.organizationId)]);
  return {
    ...choiceOf(model),
    models: (models ?? []).map(({ id, name, pricing, searches }) => ({
      id,
      name,
      pricing,
      searches,
    })),
    unavailable: models === null ? AGENT_UNAVAILABLE_MESSAGE : null,
  };
};

/** A model must be one the gateway serves now: one it stops serving fails the next model call. */
export const setAgentModel = async (
  workspace: WorkspaceContext,
  model: string | null,
  catalog: ModelCatalog,
) => {
  if (model !== null) {
    const served = await catalog();
    if (served === null) {
      throw preconditionFailed(AGENT_UNAVAILABLE_MESSAGE);
    }
    if (!served.some(({ id }) => id === model)) {
      throw badRequest(`The AI Gateway serves no model "${model}".`);
    }
  }
  await db
    .insert(aiSettings)
    .values({ model, organizationId: workspace.organizationId })
    .onConflictDoUpdate({ set: { model }, target: aiSettings.organizationId });
  return choiceOf(model);
};
