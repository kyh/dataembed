import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Actor, JsonValue } from "@repo/contract/crm/value-schema";

import type { BookkeepingPlan, BookkeepingState, PlanBase, StoredCell } from "./bookkeeping-plan";
import {
  createdPlan,
  deletedPlan,
  enrichedPlan,
  lockedRecordIds,
  MAX_RECORD_LOCKS,
  planLocks,
  resolvePlan,
  updatedPlan,
} from "./bookkeeping-plan";
import type { OverlayWrite } from "./overlay";

/**
 * What a write books, worked out without a database (`bookkeeping-plan.ts`): which cells are
 * written over what, which records are tombstoned, what each event lists, and which locks a plan
 * takes. Booking against Postgres is in `bookkeeping.test.ts`.
 */
const actor: Actor = { id: "u1", name: "Ann", type: "user" };
const NAME = "a-name";
const NOTE = "b-note";
const SCORE = "c-score";

/** A write with a source part, which took `seq` in its source transaction (also its floor). */
const base = (seq: number): PlanBase => ({
  actor,
  floorSeq: seq,
  objectId: "object",
  organizationId: "org",
  sourceSeq: { at: "2026-10-26T09:00:00.000000Z", seq },
  writeId: `write-${seq}`,
});

/** A write without a source part: it takes its seq when it books (its floor before its lookup). */
const overlayOnly: PlanBase = { ...base(0), sourceSeq: null, writeId: "overlay-only" };

const cell = (recordId: string, attributeId: string, value?: OverlayWrite["value"]) => ({
  attributeId,
  error: null,
  provenance: { actor },
  recordId,
  status: "done" as const,
  value,
});

const stored = (cells: Record<string, Record<string, StoredCell>>): BookkeepingState["stored"] =>
  new Map(
    Object.entries(cells).map(([recordId, byAttribute]) => [
      recordId,
      new Map(Object.entries(byAttribute)),
    ]),
  );

const state = (overrides: Partial<BookkeepingState> = {}): BookkeepingState => ({
  liveAttributeIds: new Set([NAME, NOTE, SCORE]),
  stored: new Map(),
  tombstoned: new Set(),
  ...overrides,
});

const row = (id: string, values: Record<string, JsonValue>) => ({ id, values });

/** Resolves a plan at the seq its source part took. */
const resolve = (plan: BookkeepingPlan, booking: BookkeepingState) =>
  resolvePlan(plan, plan.sourceSeq?.seq ?? 0, booking);

describe("bookkeeping plans", () => {
  test("P1 a cell a write with a higher seq set is skipped and left out of the event", () => {
    const plan = updatedPlan(
      base(100),
      [{ cells: [cell("1", NOTE, "mine"), cell("1", SCORE, 5)], columns: [], recordId: "1" }],
      null,
    );
    const resolved = resolve(
      plan,
      state({
        stored: stored({
          "1": {
            [NOTE]: { status: "done", value: "later", writeSeq: 101 },
            [SCORE]: { status: "done", value: 1, writeSeq: 99 },
          },
        }),
      }),
    );
    assert.deepEqual(
      resolved.cells.map((written) => written.attributeId),
      [SCORE],
    );
    assert.deepEqual(resolved.events, [
      { changes: [{ after: 5, attributeId: SCORE, before: 1 }], recordId: "1" },
    ]);
    // A cell set by this very write (a retry after an attempt that committed) is written again
    // (the upsert's guard leaves it), and lists no change.
    const again = resolve(
      plan,
      state({
        stored: stored({
          "1": {
            [NOTE]: { status: "done", value: "mine", writeSeq: 100 },
            [SCORE]: { status: "done", value: 5, writeSeq: 100 },
          },
        }),
      }),
    );
    assert.equal(again.cells.length, 2);
    assert.deepEqual(again.events, []);
  });

  test("P2 a status-only cell keeps value and write_seq, and is skipped when superseded", () => {
    const running = { ...cell("1", NOTE), provenance: undefined, status: "running" as const };
    const plan = enrichedPlan(base(200), [running]);
    const older = resolve(
      plan,
      state({ stored: stored({ "1": { [NOTE]: { status: "done", value: "x", writeSeq: 150 } } }) }),
    );
    assert.deepEqual(older.cells, [running], "written: status only, no value");
    assert.deepEqual(older.events, [], "running is no enrichment");
    const newer = resolve(
      plan,
      state({ stored: stored({ "1": { [NOTE]: { status: "done", value: "x", writeSeq: 201 } } }) }),
    );
    assert.deepEqual(newer.cells, [], "a later value write's cell keeps its status");
  });

  test("P3 a tombstoned record gets no cells, keeps its event, and reports its cells dropped", () => {
    const update = updatedPlan(
      base(300),
      [
        {
          cells: [cell("1", NOTE, "gone")],
          columns: [{ attributeId: NAME, column: "name" }],
          recordId: "1",
        },
      ],
      { before: new Map([["1", row("1", { name: "Old" })]]), rows: [row("1", { name: "New" })] },
    );
    const resolved = resolve(update, state({ tombstoned: new Set(["1"]) }));
    assert.deepEqual(resolved.cells, []);
    assert.deepEqual(resolved.dropped, [{ attributeId: NOTE, recordId: "1" }]);
    assert.deepEqual(resolved.events, [
      { changes: [{ after: "New", attributeId: NAME, before: "Old" }], recordId: "1" },
    ]);
    const create = createdPlan(
      base(301),
      "2",
      [{ after: "Cy", attributeId: NAME }],
      [cell("2", NOTE, "gone too")],
    );
    const created = resolve(create, state({ tombstoned: new Set(["2"]) }));
    assert.deepEqual(created.cells, []);
    assert.deepEqual(created.cleared, [], "a tombstoned create clears nothing");
    assert.deepEqual(created.dropped, [{ attributeId: NOTE, recordId: "2" }]);
    assert.deepEqual(created.events, [
      { changes: [{ after: "Cy", attributeId: NAME, before: null }], recordId: "2" },
    ]);
    const live = resolve(create, state());
    assert.deepEqual(live.cleared, ["2"]);
    assert.deepEqual(
      live.events[0]?.changes.map((change) => change.attributeId),
      [NAME, NOTE],
    );
  });

  test("P4 repeated updates of a record merge into first before and last after", () => {
    const plan = updatedPlan(
      base(400),
      [
        {
          cells: [cell("1", NOTE, "first")],
          columns: [{ attributeId: NAME, column: "name" }],
          recordId: "1",
        },
        { cells: [], columns: [{ attributeId: SCORE, column: "score" }], recordId: "2" },
        {
          cells: [cell("1", NOTE, "last")],
          columns: [
            { attributeId: NAME, column: "name" },
            { attributeId: SCORE, column: "score" },
          ],
          recordId: "1",
        },
        { cells: [], columns: [{ attributeId: SCORE, column: "score" }], recordId: "2" },
      ],
      {
        before: new Map([
          ["1", row("1", { name: "A", score: 1 })],
          ["2", row("2", { score: 7 })],
        ]),
        rows: [
          row("1", { name: "B", score: 1 }),
          row("2", { score: 8 }),
          row("1", { name: "C", score: 1 }),
          row("2", { score: 7 }),
        ],
      },
    );
    assert.deepEqual(
      plan.records.map((record) => [record.recordId, record.columnChanges, record.cells]),
      [
        ["1", [{ after: "C", attributeId: NAME, before: "A" }], [cell("1", NOTE, "last")]],
        ["2", [], []],
      ],
      "score 1 → 1 and 7 → 8 → 7 changed nothing",
    );
    const resolved = resolve(plan, state());
    assert.deepEqual(
      resolved.events.map((event) => event.recordId),
      ["1"],
      "one event per changed record",
    );
  });

  test("P5 NUL and lone surrogates in source values are cleaned, keys included", () => {
    const plan = updatedPlan(
      base(500),
      [{ cells: [], columns: [{ attributeId: NAME, column: "doc" }], recordId: "1" }],
      {
        before: new Map([["1", row("1", { doc: { "k\u0000ey": ["a\u0000b", "\uD800"] } })]]),
        rows: [row("1", { doc: "plain\u0000" })],
      },
    );
    assert.deepEqual(plan.records[0]?.columnChanges, [
      { after: "plain", attributeId: NAME, before: { key: ["ab", "�"] } },
    ]);
    const create = createdPlan(base(501), "2", [{ after: "x\u0000", attributeId: NAME }], []);
    assert.deepEqual(create.records[0]?.columnChanges, [
      { after: "x", attributeId: NAME, before: null },
    ]);
  });

  test("P6 enriched changes come from the cells written, before and finished as stored", () => {
    const plan = enrichedPlan(base(600), [
      cell("1", NOTE, "same"),
      cell("1", SCORE, 3),
      cell("2", NOTE, "new"),
      { ...cell("2", SCORE), provenance: undefined },
      { ...cell("3", NOTE, "superseded") },
    ]);
    const resolved = resolve(
      plan,
      state({
        stored: stored({
          "1": {
            [NOTE]: { status: "done", value: "same", writeSeq: 10 },
            [SCORE]: { status: "running", value: 3, writeSeq: 10 },
          },
          "2": { [SCORE]: { status: "running", value: 9, writeSeq: 0 } },
          "3": { [NOTE]: { status: "done", value: "user", writeSeq: 601 } },
        }),
      }),
    );
    assert.deepEqual(resolved.events, [
      // NOTE was done with that value already; SCORE finished (running → done).
      { changes: [{ after: 3, attributeId: SCORE, before: 3 }], recordId: "1" },
      {
        changes: [
          { after: "new", attributeId: NOTE, before: null },
          { after: 9, attributeId: SCORE, before: 9 },
        ],
        recordId: "2",
      },
    ]);
  });

  test("P7 an AI's done value superseded by a user's note with a higher seq books no enrichment", () => {
    const ai = enrichedPlan(base(300), [cell("1", NOTE, "AI's guess")]);
    const resolved = resolve(
      ai,
      state({
        stored: stored({ "1": { [NOTE]: { status: "done", value: "User", writeSeq: 301 } } }),
      }),
    );
    assert.deepEqual(resolved.cells, []);
    assert.deepEqual(resolved.events, []);
  });

  test("P8 locks: column-only records aren't locked; a plan over 64 locks its object only", () => {
    const small = updatedPlan(
      base(800),
      [
        { cells: [], columns: [{ attributeId: NAME, column: "name" }], recordId: "1" },
        { cells: [cell("2", NOTE, "x")], columns: [], recordId: "2" },
      ],
      {
        before: new Map([["1", row("1", { name: "A" })]]),
        rows: [row("1", { name: "B" }), row("2", {})],
      },
    );
    assert.deepEqual(lockedRecordIds(small), ["2"]);
    assert.deepEqual(planLocks(small), { object: "shared", recordIds: ["2"] });
    const ids = Array.from({ length: MAX_RECORD_LOCKS + 1 }, (_, index) => String(index));
    const big = enrichedPlan(
      base(801),
      ids.map((id) => cell(id, NOTE, "x")),
    );
    assert.deepEqual(planLocks(big), { object: "exclusive", recordIds: [] });
    const edge = enrichedPlan(
      base(802),
      ids.slice(1).map((id) => cell(id, NOTE, "x")),
    );
    assert.equal(planLocks(edge).recordIds.length, MAX_RECORD_LOCKS);
    // Creates and deletes lock every record they name, cells or not.
    assert.deepEqual(lockedRecordIds(createdPlan(base(803), "9", [], [])), ["9"]);
    assert.deepEqual(lockedRecordIds(deletedPlan(base(804), ["7", "7", "8"])), ["7", "8"]);
  });

  test("a delete books one event per record and clears their cells below its seq", () => {
    const plan = deletedPlan(base(900), ["1", "2", "1"]);
    const resolved = resolve(plan, state({ tombstoned: new Set(["1"]) }));
    assert.deepEqual(resolved.events, [
      { changes: [], recordId: "1" },
      { changes: [], recordId: "2" },
    ]);
    assert.deepEqual(resolved.cleared, ["1", "2"], "a delete is never tombstoned");
    assert.deepEqual(resolved.cells, []);
  });

  test("a write without a source part is resolved at the seq it booked at, over every cell stored", () => {
    const plan = updatedPlan(
      overlayOnly,
      [{ cells: [cell("1", NOTE, "mine")], columns: [], recordId: "1" }],
      null,
    );
    assert.equal(plan.sourceSeq, null);
    const resolved = resolvePlan(
      plan,
      1001,
      state({
        stored: stored({ "1": { [NOTE]: { status: "done", value: "booked", writeSeq: 1000 } } }),
      }),
    );
    assert.deepEqual(resolved.cells, [cell("1", NOTE, "mine")]);
    assert.deepEqual(resolved.events, [
      { changes: [{ after: "mine", attributeId: NOTE, before: "booked" }], recordId: "1" },
    ]);
  });

  test("cells and changes of attributes that are gone are dropped, not reported", () => {
    const plan = createdPlan(
      base(950),
      "1",
      [{ after: "x", attributeId: NAME }],
      [cell("1", NOTE, "n"), cell("1", SCORE, 2)],
    );
    const resolved = resolve(plan, state({ liveAttributeIds: new Set([SCORE]) }));
    assert.deepEqual(
      resolved.cells.map((written) => written.attributeId),
      [SCORE],
    );
    assert.deepEqual(resolved.dropped, []);
    assert.deepEqual(resolved.events, [
      { changes: [{ after: 2, attributeId: SCORE, before: null }], recordId: "1" },
    ]);
  });
});
