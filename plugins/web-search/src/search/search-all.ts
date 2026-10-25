import { describeProviderError } from "../lib/safe-error";
import type { RankedList } from "./fusion";
import type { SearchProvider } from "./providers/types";

export interface ProviderFailure {
  /** The raw error, for the server log only: provider text can echo request details. */
  cause: unknown;
  /** The provider's id. */
  provider: string;
  /** What went wrong in safe words, derived from the status or kind ("Exa timed out"). */
  summary: string;
}

export interface SearchAllOutcome {
  failures: ProviderFailure[];
  /** One list per call that answered, even with no results. */
  lists: RankedList[];
}

/**
 * Runs every query against every provider concurrently. One provider failing (bad key, rate
 * limit, timeout) never sinks the search: its failure is reported and the other lists stand.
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
      outcome.failures.push({
        cause: result.reason,
        provider: call.provider.id,
        summary: describeProviderError(call.provider, result.reason),
      });
    }
  }
  return outcome;
};
