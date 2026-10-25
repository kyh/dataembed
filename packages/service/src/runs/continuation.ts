/**
 * Continuing a run in a fresh invocation. Serverless functions have a time limit, so when an
 * invocation's budget is spent the engine releases the run's lease and POSTs to
 * `/api/runs/:id/continue` on its own deployment; that route drives the run in a new invocation.
 * The bearer is an HMAC of the run id under a key derived from `BETTER_AUTH_SECRET`, so only the
 * server can mint it and a token continues exactly one run.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { deriveSecret } from "../crypto/derive-secret";
import { appOrigin, selfCallHeaders } from "./app-origin";

const CONTINUE_TIMEOUT_MS = 10_000;
const BEARER = /^Bearer\s+(?<token>\S+)$/iu;

/** The bearer that authorizes continuing `runId`. */
export const continuationToken = (runId: string) =>
  createHmac("sha256", deriveSecret("run-engine")).update(`continue:${runId}`).digest("base64url");

/** True when the request carries the continuation bearer for `runId`. */
export const isContinuationAuthorized = (headers: Headers, runId: string) => {
  const presented = BEARER.exec(headers.get("authorization")?.trim() ?? "")?.groups?.token;
  if (!presented) {
    return false;
  }
  const expected = Buffer.from(continuationToken(runId));
  const actual = Buffer.from(presented);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/**
 * Asks the app to continue `runId` in a new invocation. Failures are logged, not thrown: the run's
 * lease is already released, so the next reader of the run re-kicks it.
 */
export const requestContinuation = async (runId: string) => {
  const url = `${appOrigin()}/api/runs/${encodeURIComponent(runId)}/continue`;
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${continuationToken(runId)}`, ...selfCallHeaders() },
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
