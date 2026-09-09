import { z } from "zod";

import { client } from "@/orpc/react";

/** Websets created before sign-in, claimable once the visitor has an account. */
const STORAGE_KEY = "dataembed:anon-sessions";

/** Mirrors the `claimSessionsInput` cap — a longer list is rejected server-side. */
const CAP = 20;

const storedIds = z.array(z.uuid());

const read = (): string[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = storedIds.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
};

export const rememberAnonSession = (sessionId: string) => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const next = [...read().filter((id) => id !== sessionId), sessionId].slice(-CAP);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // localStorage unavailable — the session just won't be claimable on sign-in.
  }
};

/**
 * Attaches the stored ids to the signed-in user, then clears them. Returns how
 * many were claimed so callers can skip cache work when there was nothing to
 * do. Rejects if the claim call fails, leaving the ids in place for a retry.
 */
export const claimAnonSessions = async (): Promise<number> => {
  const sessionIds = read();
  if (sessionIds.length > 0) {
    await client.search.claimSessions({ sessionIds });
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // A failed clear only costs a redundant, idempotent claim next time.
  }
  return sessionIds.length;
};
