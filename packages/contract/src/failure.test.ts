import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";

import type { Failure } from "./failure.ts";
import { failureOf, isRetryable } from "./failure.ts";

const TRANSIENT_MESSAGE = "This couldn't load. Trying again usually fixes it.";

describe("failureOf", () => {
  test("sorts each code by the way back", () => {
    const kinds = {
      BAD_GATEWAY: "transient",
      BAD_REQUEST: "invalid",
      CONFLICT: "stale",
      FORBIDDEN: "forbidden",
      GATEWAY_TIMEOUT: "transient",
      NOT_FOUND: "missing",
      PENDING_APPROVAL: "blocked",
      PRECONDITION_FAILED: "blocked",
      SERVICE_UNAVAILABLE: "transient",
      SOMETHING_NEW: "transient",
      SQL_ERROR: "invalid",
      TOO_MANY_REQUESTS: "transient",
      UNAUTHORIZED: "forbidden",
    } satisfies Record<string, Failure["kind"]>;

    for (const [code, kind] of Object.entries(kinds)) {
      assert.equal(failureOf(new ORPCError(code, { message: "Why" })).kind, kind, code);
    }
  });

  test("a changed list or table is stale, whatever the code", () => {
    assert.equal(
      failureOf(new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" } })).kind,
      "stale",
    );
    assert.equal(
      failureOf(new ORPCError("PRECONDITION_FAILED", { data: { reason: "table-changed" } })).kind,
      "stale",
    );
  });

  test("a write that may have been saved is unconfirmed, never transient: retrying could repeat it", () => {
    const lost = failureOf(
      new ORPCError("BAD_GATEWAY", {
        data: { reason: "may-have-saved" },
        message: "The change may have been saved. Check before trying again.",
      }),
    );

    assert.deepEqual(lost, {
      kind: "unconfirmed",
      message: "The change may have been saved. Check before trying again.",
    });
    assert.equal(isRetryable(lost), false);
  });

  test("keeps the service's message, but says plainly when anything else went wrong", () => {
    assert.deepEqual(
      failureOf(
        new ORPCError("SERVICE_UNAVAILABLE", {
          message: "The database isn't available right now. Try again in a moment.",
        }),
      ),
      {
        kind: "transient",
        message: "The database isn't available right now. Try again in a moment.",
      },
    );

    for (const thrown of [
      new ORPCError("INTERNAL_SERVER_ERROR", { message: "boom at line 12" }),
      new TypeError("Failed to fetch"),
      Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      "a thrown string",
    ]) {
      assert.deepEqual(failureOf(thrown), { kind: "transient", message: TRANSIENT_MESSAGE });
    }
  });
});

test("only a stale or transient failure is worth retrying", () => {
  const retryable = (
    ["missing", "forbidden", "invalid", "blocked", "stale", "unconfirmed", "transient"] as const
  )
    .filter((kind) => isRetryable({ kind, message: "" }))
    .toSorted();

  assert.deepEqual(retryable, ["stale", "transient"]);
  assert.equal(isRetryable({ dataSource: "s1", kind: "needs_password", message: "" }), false);
});

test("a local source's computer asking for its password names the source", () => {
  const message = "Warehouse is on Kim's Mac, which needs its password.";

  const asked = (dataSource: string | null) =>
    new ORPCError("PRECONDITION_FAILED", {
      data: { dataSource, reason: "needs-password" },
      message,
    });

  assert.deepEqual(failureOf(asked("s1")), { dataSource: "s1", kind: "needs_password", message });
  assert.equal(failureOf(asked(null)).kind, "blocked");
});
