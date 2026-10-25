import { z } from "zod";

import type { ActionDefinition } from "@repo/plugin-sdk/server";

import { warnRaw } from "./lib/safe-error";
import { fuseRankedLists } from "./search/fusion";
import { NO_PROVIDER_MESSAGE, resolveProviders } from "./search/providers/resolve-providers";
import { searchAll } from "./search/search-all";
import { parseSettings } from "./settings";

const DEFAULT_LIMIT = 10;

export const webSearchActionInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(`How many results to return (default ${DEFAULT_LIMIT}, capped by Max results)`),
  query: z.string().trim().min(1).max(500).describe("The web search query"),
});

/**
 * A read-only search for agents: every configured provider, rank-fused and deduped, returned
 * inline as `{ title, url, snippet, providers }[]`. Nothing is written.
 */
export const webSearchAction: ActionDefinition<typeof webSearchActionInput> = {
  description:
    "Searches the web with every configured provider and returns the rank-fused results (title, url, snippet, providers). Writes nothing.",
  execute: async ({ ctx, input }) => {
    const providers = await resolveProviders(ctx);
    if (providers.length === 0) {
      return { data: [], kind: "result", message: NO_PROVIDER_MESSAGE };
    }
    const { maxResults } = parseSettings(ctx.settings);
    const limit = Math.min(input.limit ?? DEFAULT_LIMIT, maxResults);
    const { failures, lists } = await searchAll({
      limit,
      providers,
      queries: [input.query],
      signal: ctx.signal,
    });
    for (const failure of failures) {
      warnRaw(`${failure.provider} search failed`, failure.cause);
    }

    const results = fuseRankedLists([], lists)
      .slice(0, limit)
      .map(({ providers: sources, snippet, title, url }) => ({
        providers: sources,
        snippet,
        title,
        url,
      }));
    const failed = [...new Set(failures.map((failure) => failure.summary))];
    const note = failed.length > 0 ? ` (${failed.join("; ")})` : "";
    return {
      data: results,
      kind: "result",
      message: `${results.length} results for "${input.query}"${note}.`,
    };
  },
  icon: "search",
  id: "web-search",
  input: webSearchActionInput,
  readOnly: true,
  target: "workspace",
  title: "Search the web",
};
