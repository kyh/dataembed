import type { RankedList } from "./fusion";
import type { SearchProvider } from "./providers/types";

export interface ProviderFailure {
  error: string;
  provider: string;
}

export interface SearchAllOutcome {
  failures: ProviderFailure[];
  lists: RankedList[];
}

/**
 * Runs every query against every provider concurrently. One provider failing (bad key, rate
 * limit, timeout) never sinks the search: its error is reported and the other lists stand.
 */
export const searchAll = async (options: {
  limit: number;
  providers: readonly SearchProvider[];
  queries: readonly string[];
  signal: AbortSignal;
}): Promise<SearchAllOutcome> => {
  const calls = options.queries.flatMap((query) =>
    options.providers.map((provider) => ({ provider, query })),
  );
  const settled = await Promise.allSettled(
    calls.map(({ provider, query }) =>
      provider.search(query, { limit: options.limit, signal: options.signal }),
    ),
  );

  const outcome: SearchAllOutcome = { failures: [], lists: [] };
  for (const [index, result] of settled.entries()) {
    const call = calls[index];
    if (!call) {
      continue;
    }
    if (result.status === "fulfilled") {
      outcome.lists.push({ provider: call.provider.id, results: result.value });
    } else {
      const error = result.reason instanceof Error ? result.reason.message : "Unknown error";
      outcome.failures.push({ error, provider: call.provider.id });
    }
  }
  return outcome;
};
