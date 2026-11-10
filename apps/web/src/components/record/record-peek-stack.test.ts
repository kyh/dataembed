import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PeekAction, PeekState } from "./record-peek-stack";
import { MAX_PEEK_DEPTH, closedPeek, peekReducer } from "./record-peek-stack";

const DEALS = "/acme/objects/deals";
const HOME = "/acme";

const record = (recordId: string, object = "companies") => ({ object, recordId });
const fromPage = (recordId: string, object?: string): PeekAction => ({
  from: "page",
  kind: "open",
  record: record(recordId, object),
});
const fromPeek = (recordId: string, object?: string): PeekAction => ({
  from: "peek",
  kind: "open",
  record: record(recordId, object),
});
const run = (actions: readonly PeekAction[], from: PeekState = closedPeek(DEALS)) => {
  let peek = from;
  for (const action of actions) {
    peek = peekReducer(peek, action);
  }
  return peek;
};
/** What the sheet shows: nothing, or its records oldest first, and whether it is open. */
const shows = (peek: PeekState) =>
  peek.kind === "closed"
    ? { at: peek.at, kind: peek.kind }
    : {
        at: peek.at,
        kind: peek.kind,
        records: [...peek.trail, peek.top].map((entry) => `${entry.object}/${entry.recordId}`),
      };

describe("the record peek", () => {
  test("opening from the page starts over; from inside the sheet pushes or goes back", () => {
    const deep = run([fromPage("1"), fromPeek("7", "people"), fromPeek("2")]);
    assert.deepEqual(shows(deep).records, ["companies/1", "people/7", "companies/2"]);
    assert.deepEqual(shows(run([fromPeek("7", "people")], deep)).records, [
      "companies/1",
      "people/7",
    ]);
    // The same id of another object is another record.
    assert.deepEqual(shows(run([fromPeek("7")], deep)).records, [
      "companies/1",
      "people/7",
      "companies/2",
      "companies/7",
    ]);
    assert.deepEqual(shows(run([fromPage("9")], deep)), {
      at: DEALS,
      kind: "open",
      records: ["companies/9"],
    });
  });

  test(`keeps the last ${MAX_PEEK_DEPTH}`, () => {
    const peek = run([
      fromPage("0"),
      ...Array.from({ length: MAX_PEEK_DEPTH + 1 }, (_, at) => fromPeek(String(at + 1))),
    ]);
    const { records = [] } = shows(peek);
    assert.equal(records.length, MAX_PEEK_DEPTH);
    assert.equal(records[0], "companies/2");
    assert.equal(records.at(-1), `companies/${MAX_PEEK_DEPTH + 1}`);
  });

  test("back pops one; from the first, or on close, it slides out still showing it", () => {
    const peek = run([fromPage("1"), fromPeek("2")]);
    assert.deepEqual(shows(run([{ kind: "back" }], peek)).records, ["companies/1"]);
    const closing = run([{ kind: "back" }, { kind: "back" }], peek);
    assert.deepEqual(shows(closing), { at: DEALS, kind: "closing", records: ["companies/1"] });
    assert.deepEqual(shows(run([{ kind: "close" }], peek)), {
      at: DEALS,
      kind: "closing",
      records: ["companies/1", "companies/2"],
    });
    assert.deepEqual(run([{ kind: "exited" }], closing), closedPeek(DEALS));
  });

  test("another page closes it, and coming back doesn't open it again", () => {
    const open = run([fromPage("1")]);
    const left = run([{ at: HOME, kind: "navigated" }], open);
    assert.deepEqual(shows(left), { at: HOME, kind: "closing", records: ["companies/1"] });
    const back = run([{ at: DEALS, kind: "navigated" }], left);
    assert.deepEqual(shows(back), { at: DEALS, kind: "closing", records: ["companies/1"] });
    assert.deepEqual(run([{ kind: "exited" }], back), closedPeek(DEALS));
    assert.deepEqual(
      run(
        [{ kind: "exited" }, { at: HOME, kind: "navigated" }, { at: DEALS, kind: "navigated" }],
        left,
      ),
      closedPeek(DEALS),
    );
    assert.deepEqual(shows(run([fromPage("2")], back)), {
      at: DEALS,
      kind: "open",
      records: ["companies/2"],
    });
  });

  test("an action the state doesn't take returns the very state", () => {
    const open = run([fromPage("1")]);
    const closing = run([{ kind: "close" }], open);
    const closed = closedPeek(DEALS);
    const same: [PeekState, PeekAction][] = [
      [open, { at: DEALS, kind: "navigated" }],
      [open, fromPeek("1")],
      [open, { kind: "exited" }],
      [closing, fromPeek("2")],
      [closing, { kind: "back" }],
      [closing, { kind: "close" }],
      [closed, fromPeek("2")],
      [closed, { kind: "back" }],
      [closed, { kind: "close" }],
      [closed, { kind: "exited" }],
    ];
    for (const [peek, action] of same) {
      assert.equal(peekReducer(peek, action), peek, `${peek.kind} ignores ${action.kind}`);
    }
  });
});
