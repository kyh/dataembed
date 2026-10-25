import type { PluginContext } from "@repo/plugin-sdk/server";

import { createExaProvider } from "./exa-provider";
import { createFirecrawlProvider } from "./firecrawl-provider";
import { createGatewayProvider, isGatewayModel } from "./gateway-provider";
import { createParallelProvider } from "./parallel-provider";
import type { SearchProvider } from "./types";

/**
 * Every configured provider participates: the modalities (semantic, agent-ranked, keyword SERP,
 * gateway Perplexity) surface different slices of the web, and fusion rewards agreement. Keys
 * come from the workspace's secrets (or the deployment's env fallback); the gateway provider
 * joins when the workspace model runs on the AI Gateway.
 */
export const resolveProviders = async (ctx: PluginContext): Promise<SearchProvider[]> => {
  const [exaKey, parallelKey, firecrawlKey, model] = await Promise.all([
    ctx.secrets.get("exaApiKey"),
    ctx.secrets.get("parallelApiKey"),
    ctx.secrets.get("firecrawlApiKey"),
    ctx.ai.model(),
  ]);

  const providers: SearchProvider[] = [];
  if (exaKey) {
    providers.push(createExaProvider(exaKey));
  }
  if (parallelKey) {
    providers.push(createParallelProvider(parallelKey));
  }
  if (firecrawlKey) {
    providers.push(createFirecrawlProvider(firecrawlKey));
  }
  if (model && isGatewayModel(model)) {
    providers.push(createGatewayProvider(model));
  }
  return providers;
};

export const NO_PROVIDER_MESSAGE =
  "Add an Exa, Parallel or Firecrawl API key, or run the workspace model on the AI Gateway, to search the web.";
