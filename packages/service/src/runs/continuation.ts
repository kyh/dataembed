/**
 * Continuing a run in a fresh invocation. Serverless functions have a time limit, so when an
 * invocation's budget is spent the engine releases the run's lease and POSTs to
 * `/api/runs/:id/continue` on its own deployment; that route drives the run in a new invocation.
 * The bearer is an HMAC of the run id under a key derived from `BETTER_AUTH_SECRET`, so only the
 * server can mint it and a token continues exactly one run.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { bearerToken } from "../api-keys/api-key-auth";
import { APP_URL, withProtectionBypass } from "../auth/app-url";
import { deriveSecret } from "../crypto/derive-secret";

const CONTINUE_TIMEOUT_MS = 10_000;

/** The bearer that authorizes continuing `runId`. */
export const continuationToken = (runId: string) =>
  createHmac("sha256", deriveSecret("run-engine")).update(`continue:${runId}`).digest("base64url");

/** True when the request carries the continuation bearer for `runId`. */
export const isContinuationAuthorized = (headers: Headers, runId: string) => {
  const presented = bearerToken(headers);
  if (!presented) {
    return false;
  }
  const expected = Buffer.from(continuationToken(runId));
  const actual = Buffer.from(presented);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/**
 * Asks the app to continue `runId` in a new invocation, at the app's origin (`APP_URL`: background
 * work has no request to read it from). Failures are logged, not thrown: the run's lease is
 * already released, so the workspace's next maintenance tick re-kicks it (`maintainWorkspace`).
 */
export const requestContinuation = async (runId: string) => {
  const url = `${APP_URL}/api/runs/${encodeURIComponent(runId)}/continue`;
  try {
    const response = await fetch(url, {
      headers: withProtectionBypass({ authorization: `Bearer ${continuationToken(runId)}` }),
      method: "POST",
      signal: AbortSignal.timeout(CONTINUE_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[runs] continuing run ${runId} returned ${response.status}`);
    }
  } catch (error) {
    console.error(`[runs] couldn't continue run ${runId} at ${url}`, error);
  }
};
