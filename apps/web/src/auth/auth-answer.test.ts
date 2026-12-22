import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createAuthClient } from "better-auth/client";

import { answerOf } from "./auth-answer.ts";

const signOutAnswering = async (respond: () => Response) => {
  const client = createAuthClient({
    baseURL: "http://app.test",
    fetchOptions: {
      customFetchImpl: async () => await Promise.resolve(respond()),
      throw: true,
    },
  });

  return await answerOf(client.signOut());
};

const refused = () =>
  Response.json(
    { code: "INVALID_OTP", message: "Invalid OTP" },
    { status: 400, statusText: "BAD_REQUEST" },
  );

describe("answerOf", () => {
  test("a call that went through carries its data", async () => {
    assert.deepEqual(await signOutAnswering(() => Response.json({ success: true })), {
      data: { success: true },
      error: null,
    });
  });

  test("a refusal carries the server's code and message, not the status text it was thrown with", async () => {
    assert.deepEqual(await signOutAnswering(refused), {
      data: null,
      error: { code: "INVALID_OTP", message: "Invalid OTP", status: 400 },
    });
  });

  test("a refusal that says nothing keeps its status", async () => {
    assert.deepEqual(await signOutAnswering(() => new Response(null, { status: 502 })), {
      data: null,
      error: { code: undefined, message: undefined, status: 502 },
    });
  });

  test("a call the server never answered throws", async () => {
    await assert.rejects(answerOf(Promise.reject(new TypeError("fetch failed"))), TypeError);
  });
});
