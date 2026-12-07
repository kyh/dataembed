import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";

import type { SchemaChange } from "./schema-change-state.ts";
import {
  applyInputOf,
  applyRefusalOf,
  failedOutcomeOf,
  previewStateOf,
} from "./schema-change-state.ts";

const change: SchemaChange = {
  columns: [{ name: "notes", type: "text" }],
  target: { kind: "object", object: "deals" },
};

const STATEMENTS = ['ALTER TABLE "public"."deals"\n  ADD COLUMN "notes" text'];
const answered = { data: { refusal: null, statements: STATEMENTS }, error: null };
const nothingYet = { data: undefined, error: null, isPlaceholderData: false };

describe("previewStateOf", () => {
  test("a form that makes no change yet is incomplete", () => {
    assert.deepEqual(previewStateOf(null, null, nothingYet), { kind: "incomplete" });
  });

  test("the first fetch is checking, with nothing to show yet", () => {
    assert.deepEqual(previewStateOf(change, change, nothingYet), {
      kind: "checking",
      previous: null,
    });
  });

  test("while debouncing it keeps showing the previous preview, checking", () => {
    assert.deepEqual(previewStateOf(change, null, { ...answered, isPlaceholderData: true }), {
      kind: "checking",
      previous: answered.data,
    });
  });

  test("a placeholder answer is never ready, even one with no refusal", () => {
    const state = previewStateOf(change, change, { ...answered, isPlaceholderData: true });
    assert.equal(state.kind, "checking");
  });

  test("a failed preview carries its message", () => {
    assert.deepEqual(
      previewStateOf(change, change, {
        data: undefined,
        error: new Error("Deals has no such table."),
        isPlaceholderData: false,
      }),
      { kind: "failed", message: "Deals has no such table." },
    );
  });

  test("a refused preview carries the refusal and what would run", () => {
    const refusal = "Sales doesn't allow schema changes.";
    assert.deepEqual(
      previewStateOf(change, change, {
        data: { refusal, statements: STATEMENTS },
        error: null,
        isPlaceholderData: false,
      }),
      { kind: "refused", refusal, statements: STATEMENTS },
    );
  });

  test("a ready preview carries the very change its statements are for", () => {
    const state = previewStateOf(change, change, { ...answered, isPlaceholderData: false });
    assert.deepEqual(state, { change, kind: "ready", statements: STATEMENTS });
    assert.equal(state.kind === "ready" ? state.change : null, change);
  });
});

describe("failedOutcomeOf", () => {
  test("a change whose SQL ran is done, with the server's words", () => {
    const message = "Added notes to public.deals, but its fields weren't set up.";
    assert.deepEqual(
      failedOutcomeOf(
        new ORPCError("PRECONDITION_FAILED", { data: { reason: "schema-ran" }, message }),
      ),
      { kind: "ran", message },
    );
  });

  test("anything else ran nothing: a vanished table, a conflict, a network error", () => {
    const vanished = new ORPCError("PRECONDITION_FAILED", {
      data: { reason: "table-changed" },
      message: "The table is gone.",
    });

    const conflict = new ORPCError("CONFLICT", { message: "It has that column already." });

    for (const error of [vanished, conflict, new TypeError("Failed to fetch")]) {
      assert.deepEqual(failedOutcomeOf(error), { kind: "refused" }, error.message);
    }
  });

  test("a lost COMMIT keeps the form, since trying again can't make it twice", () => {
    const lost = new ORPCError("BAD_GATEWAY", {
      data: { reason: "may-have-saved" },
      message: "Lost the connection to the database while saving.",
    });

    assert.deepEqual(failedOutcomeOf(lost), { kind: "refused" });
  });
});

describe("applyRefusalOf", () => {
  const WORKSPACE = "acme";
  const ready = { change, kind: "ready", statements: STATEMENTS } as const;

  const refused = {
    error: new ORPCError("CONFLICT", { message: "It has that column already." }),
    variables: applyInputOf(ready, WORKSPACE),
  };

  test("nothing applied yet is no refusal", () => {
    assert.equal(applyRefusalOf({ error: null, variables: undefined }, ready, WORKSPACE), null);
  });

  test("a refused apply shows its message while the same change is shown", () => {
    assert.equal(applyRefusalOf(refused, ready, WORKSPACE), "It has that column already.");
  });

  test("an edit to the change clears the refusal", () => {
    const edited = {
      ...ready,
      change: { ...change, columns: [{ name: "summary", type: "text" }] },
    } as const;

    assert.equal(applyRefusalOf(refused, edited, WORKSPACE), null);
  });

  test("a preview that isn't ready shows no refusal", () => {
    for (const preview of [{ kind: "incomplete" }, { kind: "checking", previous: null }] as const) {
      assert.equal(applyRefusalOf(refused, preview, WORKSPACE), null, preview.kind);
    }
  });

  test("a change that ran isn't refused", () => {
    const ran = {
      error: new ORPCError("PRECONDITION_FAILED", {
        data: { reason: "schema-ran" },
        message: "Added notes to public.deals, but its fields weren't set up.",
      }),
      variables: refused.variables,
    };

    assert.equal(applyRefusalOf(ran, ready, WORKSPACE), null);
  });
});
