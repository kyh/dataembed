import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PeekAction, PeekStack } from "./record-peek-stack";
import { MAX_PEEK_DEPTH, peekStackReducer } from "./record-peek-stack";

const record = (recordId: string, object = "companies") => ({ object, recordId });
const fromPeek = (recordId: string, object?: string): PeekAction => ({
  from: "peek",
  kind: "open",
  record: record(recordId, object),
});
const run = (actions: readonly PeekAction[], from: PeekStack = []) => {
  let stack = from;
  for (const action of actions) {
    stack = peekStackReducer(stack, action);
  }
  return stack;
};
const ids = (stack: PeekStack) => stack.map((entry) => `${entry.object}/${entry.recordId}`);

describe("the peek stack", () => {
  test("opening from inside the sheet pushes; from the page starts over", () => {
    const deep = run([
      { from: "page", kind: "open", record: record("1") },
      fromPeek("7", "people"),
      fromPeek("2"),
    ]);
    assert.deepEqual(ids(deep), ["companies/1", "people/7", "companies/2"]);
    assert.deepEqual(ids(run([{ from: "page", kind: "open", record: record("9") }], deep)), [
      "companies/9",
    ]);
  });

  test("opening a record already in it goes back to it", () => {
    const stack = run([
      fromPeek("1"),
      fromPeek("7", "people"),
      fromPeek("2"),
      fromPeek("7", "people"),
    ]);
    assert.deepEqual(ids(stack), ["companies/1", "people/7"]);
    // The same id of another object is another record.
    assert.deepEqual(ids(run([fromPeek("7")], stack)), ["companies/1", "people/7", "companies/7"]);
  });

  test(`keeps the last ${MAX_PEEK_DEPTH}`, () => {
    const stack = run(Array.from({ length: MAX_PEEK_DEPTH + 2 }, (_, at) => fromPeek(String(at))));
    assert.equal(stack.length, MAX_PEEK_DEPTH);
    assert.equal(stack[0]?.recordId, "2");
    assert.equal(stack.at(-1)?.recordId, String(MAX_PEEK_DEPTH + 1));
  });

  test("back pops one, a breadcrumb goes back to its record, close empties it", () => {
    const stack = run([fromPeek("1"), fromPeek("2"), fromPeek("3")]);
    assert.deepEqual(ids(run([{ kind: "back" }], stack)), ["companies/1", "companies/2"]);
    assert.deepEqual(ids(run([{ index: 0, kind: "to" }], stack)), ["companies/1"]);
    assert.deepEqual(run([{ kind: "back" }, { kind: "back" }, { kind: "back" }], stack), []);
    assert.deepEqual(run([{ kind: "close" }], stack), []);
  });
});
