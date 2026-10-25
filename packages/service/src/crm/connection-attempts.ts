/**
 * A per-workspace cap on connection attempts to unsaved or changed databases (test, connect,
 * reconnect), so the connector can't be driven as a port scanner. Counted per server instance in
 * a sliding one-minute window: a brake on bursts, not a global quota.
 */
import { ORPCError } from "@orpc/server";

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS_PER_WINDOW = 20;
/** Workspaces tracked at once; the oldest entries are dropped beyond this. */
const MAX_TRACKED = 10_000;

const attempts = new Map<string, number[]>();

/** Records an attempt for the workspace, or throws TOO_MANY_REQUESTS when over the cap. */
export const takeConnectionAttempt = (organizationId: string, now = Date.now()) => {
  const recent = (attempts.get(organizationId) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS_PER_WINDOW) {
    attempts.set(organizationId, recent);
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Too many connection attempts. Wait a minute and try again.",
    });
  }
  attempts.delete(organizationId);
  attempts.set(organizationId, [...recent, now]);
  for (const key of attempts.keys()) {
    if (attempts.size <= MAX_TRACKED) {
      break;
    }
    attempts.delete(key);
  }
};
