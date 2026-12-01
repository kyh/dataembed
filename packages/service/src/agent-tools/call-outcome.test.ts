import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError, ValidationError } from "@orpc/server";

import { outcomeOfError } from "./call-outcome.ts";

const issues = [{ message: "Expected string", path: ["record", "values", "name"] }];

const validationFailure = (code: "BAD_REQUEST" | "INTERNAL_SERVER_ERROR") =>
  new ORPCError(code, {
    cause: new ValidationError({ invalidData: {}, issues, message: "Validation failed" }),
  });

describe("outcomeOfError", () => {
  test("input the schema refuses tells the agent what to change", () => {
    assert.deepEqual(outcomeOfError("records_get", validationFailure("BAD_REQUEST")), {
      kind: "failed",
      text: "Invalid input for records_get: record.values.name: Expected string",
    });
  });

  test("output that misses its own schema is our failure, not the agent's input", () => {
    const outcome = outcomeOfError("records_get", validationFailure("INTERNAL_SERVER_ERROR"));

    assert.equal(outcome.kind, "failed");
    assert.match(outcome.text, /^records_get failed unexpectedly\./u);
  });
});
