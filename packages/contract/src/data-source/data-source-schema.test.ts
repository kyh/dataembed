import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";

import { connectionFailureOf } from "./data-source-schema.ts";

describe("connectionFailureOf", () => {
  test("reads a refused connect as the test's failed result", () => {
    const refused = new ORPCError("BAD_REQUEST", {
      data: { kind: "auth" },
      message: 'password authentication failed for user "crm"',
    });

    assert.deepEqual(connectionFailureOf(refused), {
      kind: "auth",
      message: 'password authentication failed for user "crm"',
      ok: false,
    });
  });

  test("any other error is not a connection failure", () => {
    assert.equal(connectionFailureOf(new Error("Network error")), null);
    assert.equal(
      connectionFailureOf(
        new ORPCError("CONFLICT", {
          data: { reason: "name-taken" },
          message: 'A data source named "CRM" already exists',
        }),
      ),
      null,
    );
    assert.equal(
      connectionFailureOf(new ORPCError("BAD_REQUEST", { data: { kind: "nonsense" } })),
      null,
    );
  });
});
