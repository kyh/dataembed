import { gateway, generateText } from "ai";
import type { LanguageModel } from "ai";
import { z } from "zod";

import { GATEWAY_SEARCH_REJECTED } from "../../lib/safe-error";
import { withTimeout } from "./http";
import type { SearchCandidate, SearchProvider } from "./types";

/** Perplexity search through the gateway returns at most 20 results per call. */
const MAX_RESULTS = 20;

/** The model call wraps the search, so it gets more headroom than a plain HTTP provider. */
const GATEWAY_TIMEOUT_MS = 20_000;

const TOOL_NAME = "web_search";

const searchOutputSchema = z.object({
  results: z.array(
    z.object({ snippet: z.string().nullish(), title: z.string().nullish(), url: z.string() }),
  ),
});

// Plain string ids resolve through the AI SDK's default provider, which is the gateway.
const gatewayModelSchema = z.union([z.string(), z.object({ provider: z.literal("gateway") })]);

/**
 * True when calls to `model` go through the Vercel AI Gateway. A BYO Anthropic or OpenAI model
 * can't run the gateway's provider-executed search tool.
 */
export const isGatewayModel = (model: LanguageModel): boolean =>
  gatewayModelSchema.safeParse(model).success;

/**
 * Web search on the AI Gateway with the workspace's own model: the model is forced to call the
 * gateway's provider-executed Perplexity search tool, and candidates come only from that tool's
 * results (real URLs), never from generated text.
 */
export const createGatewayProvider = (model: LanguageModel): SearchProvider => ({
  id: "gateway",
  label: "AI Gateway search",
  rejectedKey: GATEWAY_SEARCH_REJECTED,
  search: async (query, options) => {
    const limit = Math.min(options.limit, MAX_RESULTS);
    const result = await generateText({
      abortSignal: withTimeout(options.signal, GATEWAY_TIMEOUT_MS),
      model,
      prompt: `Search the web once for this query and stop: ${query}`,
      toolChoice: { toolName: TOOL_NAME, type: "tool" },
      tools: { [TOOL_NAME]: gateway.tools.perplexitySearch({ maxResults: limit }) },
    });

    const candidates: SearchCandidate[] = [];
    for (const part of result.content) {
      if (part.type !== "tool-result") {
        continue;
      }
      const parsed = searchOutputSchema.safeParse(part.output);
      if (!parsed.success) {
        continue;
      }
      for (const item of parsed.data.results) {
        candidates.push({
          snippet: item.snippet ?? null,
          title: item.title ?? null,
          url: item.url,
        });
      }
    }
    return candidates.slice(0, limit);
  },
});
