import type { AgentToken } from "@repo/contract/ai/ai-schema";

/**
 * Short-lived bearer tokens for copilot threads. The eve client asks for the bearer before every
 * request (stream reconnects included), so a token is reused while it has more than a minute
 * left and refreshed through `agent.token` otherwise; concurrent asks share one refresh. A
 * thread's first token comes from `agent.startThread` and is seeded here so the conversation
 * doesn't fetch a second one straight away.
 */

/** Refresh this long before a token expires, so a request never leaves with a stale one. */
const REFRESH_MARGIN_MS = 60_000;

interface CachedToken {
  expiresAt: number;
  token: string;
}

export const createThreadTokens = (
  fetchToken: (threadId: string) => Promise<AgentToken>,
  clock: () => number = Date.now,
) => {
  const cached = new Map<string, CachedToken>();
  const refreshing = new Map<string, Promise<string>>();

  const seed = (token: AgentToken) => {
    cached.set(token.thread.id, { expiresAt: Date.parse(token.expiresAt), token: token.token });
  };

  const refresh = async (threadId: string) => {
    try {
      const fresh = await fetchToken(threadId);
      seed(fresh);
      return fresh.token;
    } finally {
      refreshing.delete(threadId);
    }
  };

  /** A token for the thread with at least a minute left. */
  const get = (threadId: string): Promise<string> => {
    const current = cached.get(threadId);
    if (current && current.expiresAt - clock() > REFRESH_MARGIN_MS) {
      return Promise.resolve(current.token);
    }
    const pending = refreshing.get(threadId) ?? refresh(threadId);
    refreshing.set(threadId, pending);
    return pending;
  };

  /** Drops a thread's token (it was deleted). */
  const forget = (threadId: string) => {
    cached.delete(threadId);
    refreshing.delete(threadId);
  };

  return { forget, get, seed };
};

export type ThreadTokens = ReturnType<typeof createThreadTokens>;
