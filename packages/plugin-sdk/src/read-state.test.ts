import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import type { QueryRead, ReadState } from "./read-state";
import { joinReads, readFailureOf, readStateOf, unreadable } from "./read-state";

const ROWS = ["Acme"];
const ignore = () => null;

const read = (answer: Partial<QueryRead<string[]>> = {}): QueryRead<string[]> => ({
  data: answer.data,
  error: answer.error ?? null,
  isFetching: answer.isFetching ?? false,
  refetch: answer.refetch ?? ignore,
});

const transient = () => new ORPCError("SERVICE_UNAVAILABLE", { message: "Down for a moment" });

const both = (a: string, b: number): ReadState<string> => ({ data: `${a} ${b}`, kind: "ready" });

const failed = (message: string, retry: () => void): ReadState<never> => ({
  failure: { kind: "transient", message },
  kind: "failed",
  retry,
});

describe("readStateOf", () => {
  test("loading until an answer, then ready", () => {
    assert.deepEqual(readStateOf(read()), { kind: "loading" });
    assert.deepEqual(readStateOf(read({ data: ROWS })), { data: ROWS, kind: "ready" });
  });

  test("a failure that may answer differently offers a retry that reads again", () => {
    let refetches = 0;
    const state = readStateOf(
      read({
        error: transient(),
        refetch: () => {
          refetches += 1;
        },
      }),
    );
    assert.ok(state.kind === "failed");
    assert.deepEqual(state.failure, { kind: "transient", message: "Down for a moment" });
    state.retry();
    assert.equal(refetches, 1);
  });

  test("a retry under way shows loading; a final failure doesn't flicker", () => {
    assert.deepEqual(readStateOf(read({ error: transient(), isFetching: true })), {
      kind: "loading",
    });
    assert.deepEqual(
      readStateOf(
        read({ error: new ORPCError("NOT_FOUND", { message: "Gone" }), isFetching: true }),
      ),
      { failure: { kind: "missing", message: "Gone" }, kind: "unavailable" },
    );
  });

  test("a failed refresh keeps what was read", () => {
    for (const error of [
      transient(),
      new ORPCError("CONFLICT", { message: "Changed" }),
      new ORPCError("PRECONDITION_FAILED", { message: "Source down" }),
    ]) {
      assert.deepEqual(readStateOf(read({ data: ROWS, error })), { data: ROWS, kind: "ready" });
    }
  });

  test("an answer that it's gone or out of reach replaces what was read", () => {
    assert.deepEqual(
      readStateOf(read({ data: ROWS, error: new ORPCError("NOT_FOUND", { message: "Gone" }) })),
      { failure: { kind: "missing", message: "Gone" }, kind: "unavailable" },
    );
    assert.deepEqual(
      readStateOf(read({ data: ROWS, error: new ORPCError("FORBIDDEN", { message: "Admins" }) })),
      { failure: { kind: "forbidden", message: "Admins" }, kind: "unavailable" },
    );
  });

  test("a precondition is final; a vanished table is worth reading again", () => {
    assert.deepEqual(
      readStateOf(
        read({ error: new ORPCError("PRECONDITION_FAILED", { message: "Source down" }) }),
      ),
      { failure: { kind: "blocked", message: "Source down" }, kind: "unavailable" },
    );
    const changed = readStateOf(
      read({
        error: new ORPCError("PRECONDITION_FAILED", {
          data: { reason: "table-changed" },
          message: "The table changed",
        }),
      }),
    );
    assert.equal(changed.kind, "failed");
  });
});

test("readFailureOf retries only what may answer differently", () => {
  assert.deepEqual(readFailureOf({ kind: "blocked", message: "Wait" }, ignore), {
    failure: { kind: "blocked", message: "Wait" },
    kind: "unavailable",
  });
  assert.deepEqual(readFailureOf({ kind: "stale", message: "Changed" }, ignore), {
    failure: { kind: "stale", message: "Changed" },
    kind: "failed",
    retry: ignore,
  });
});

test("unreadable is final, in its own words", () => {
  assert.deepEqual(unreadable("x"), {
    failure: { kind: "invalid", message: "x" },
    kind: "unavailable",
  });
});

describe("joinReads", () => {
  test("lays out two ready reads", () => {
    assert.deepEqual(joinReads({ data: "a", kind: "ready" }, { data: 1, kind: "ready" }, both), {
      data: "a 1",
      kind: "ready",
    });
  });

  test("unavailable wins over a failure, a failure over loading", () => {
    const missing = unreadable("No object");
    assert.deepEqual(joinReads(failed("Down", ignore), missing, both), missing);
    assert.equal(joinReads({ kind: "loading" }, failed("Down", ignore), both).kind, "failed");
    assert.deepEqual(joinReads({ data: "a", kind: "ready" }, { kind: "loading" }, both), {
      kind: "loading",
    });
  });

  test("its retry reads each failed read again", () => {
    const retried: string[] = [];
    const joined = joinReads(
      failed("First", () => retried.push("a")),
      failed("Second", () => retried.push("b")),
      both,
    );
    assert.ok(joined.kind === "failed");
    assert.equal(joined.failure.message, "First");
    joined.retry();
    assert.deepEqual(retried, ["a", "b"]);
  });
});
