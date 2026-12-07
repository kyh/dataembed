import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError, ValidationError } from "@orpc/server";

import { failureText, outcomeOfError } from "./call-outcome.ts";

const issues = [{ message: "Expected string", path: ["record", "values", "name"] }];

const validationFailure = (code: "BAD_REQUEST" | "INTERNAL_SERVER_ERROR") =>
  new ORPCError(code, {
    cause: new ValidationError({ invalidData: {}, issues, message: "Validation failed" }),
  });

describe("outcomeOfError", () => {
  test("input the schema refuses tells the agent what to change", () => {
    assert.deepEqual(outcomeOfError("records_get", validationFailure("BAD_REQUEST")), {
      guidance: "Fix each input named, then call again.",
      kind: "failed",
      text: "Invalid input for records_get: record.values.name: Expected string",
    });
  });

  test("output that misses its own schema is our failure, not the agent's input", () => {
    const outcome = outcomeOfError("records_get", validationFailure("INTERNAL_SERVER_ERROR"));

    assert.equal(outcome.kind, "failed");
    assert.match(outcome.text, /^records_get failed unexpectedly\./u);
    assert.match(outcome.kind === "failed" ? (outcome.guidance ?? "") : "", /Try again once/u);
  });

  test("a refusal keeps the guidance its handler gave", () => {
    const refused = new ORPCError("CONFLICT", {
      data: { guidance: "Call records_get again first." },
      message: "The record changed.",
    });

    assert.deepEqual(outcomeOfError("records_update", refused), {
      guidance: "Call records_get again first.",
      kind: "failed",
      text: "The record changed.",
    });
  });

  test("a refusal without guidance is its sentence alone, which already says what to do", () => {
    assert.deepEqual(
      outcomeOfError("records_get", new ORPCError("FORBIDDEN", { message: "Ask an owner." })),
      { guidance: undefined, kind: "failed", text: "Ask an owner." },
    );
  });
});

describe("failureText", () => {
  test("puts the guidance after what went wrong", () => {
    assert.equal(
      failureText({ guidance: "Read it again.", text: "It changed." }),
      "It changed.\n\nGuidance: Read it again.",
    );
    assert.equal(failureText({ text: "It changed." }), "It changed.");
  });
});
