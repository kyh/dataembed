/**
 * Helpers the copilot's tests share. Nothing here loads the database client, so a test can import
 * it before it points POSTGRES_URL where it needs (the client reads it once, when it loads): the
 * authenticator comes in as an argument for that reason.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";

/** A verified copilot caller: `principalId`'s copilot in `organizationId`, on a new thread. */
export const callerFor = (
  authenticator: string,
  organizationId: string,
  principalId: string,
): CopilotCaller => ({
  attributes: { organizationId, threadId: randomUUID() },
  authenticator,
  principalId,
  principalType: "user",
});

/** Rejects with `message` only: no SQL, no query text, no cause. */
export const assertSafeRejection = async (work: Promise<unknown>, message: string) => {
  let rejected: Error | null = null;
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Error);
    rejected = error;
  }
  assert.ok(rejected, "the call should have been refused");
  assert.equal(rejected.message, message);
  assert.equal(rejected.cause, undefined);
  assert.doesNotMatch(rejected.message, /failed query|select/iu);
};
