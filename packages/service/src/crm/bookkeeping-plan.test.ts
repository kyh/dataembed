import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Actor, JsonValue } from "@repo/contract/crm/value-schema";

import type {
  BookkeepingPlan,
  BookkeepingState,
  PlanBase,
  StoredCell,
  WritePlan,
} from "./bookkeeping-plan";
import {
  clearsRecords,
  commentPlan,
  createdPlan,
  deletedPlan,
  enrichedPlan,
  hasSourcePart,
  intentPlanSchema,
  isShownChange,
  MAX_RECORD_LOCKS,
  mergeCellWrites,
  planLocks,
  resolvePlan,
  updatedPlan,
} from "./bookkeeping-plan";
import type { OverlayWrite } from "./overlay";

/**
 * What a write books, worked out without a database (`bookkeeping-plan.ts`): which part of each
 * cell (value, status) is written over what, which records are tombstoned or cleared, what each
 * event lists, and which locks a plan takes. Booking against Postgres is in
 * `bookkeeping.test.ts`. The numbers (P1…) are the test plan's.
 */
const actor: Actor = { id: "u1", name: "Ann", type: "user" };
const NAME = "a-name";
const NOTE = "b-note";
const SCORE = "c-score";

const base = (writeId: string): PlanBase => ({
  actor,
  key: ["id"],
  objectId: "00000000-0000-4000-8000-000000000001",
  organizationId: "org",
  writeId,
});

/** `plan` ordered at `seq`. */
const at = (plan: WritePlan, seq: number): BookkeepingPlan => ({
  ...plan,
  seq: { at: "2026-10-26T09:00:00.000000Z", seq },
});

/** A write of a value (done, with the writer's provenance). */
const valueCell = (recordId: string, attributeId: string, value: JsonValue): OverlayWrite => ({
  attributeId,
  error: null,
  provenance: { actor },
  recordId,
  status: "done",
  value,
});

/** A status-only write: no value, no provenance. */
const statusCell = (
  recordId: string,
  attributeId: string,
  status: OverlayWrite["status"],
): OverlayWrite => ({ attributeId, error: null, recordId, status });

const storedCell = (
  value: JsonValue,
  valueSeq: number,
  statusSeq = valueSeq,
  status: StoredCell["status"] = "done",
): StoredCell => ({ status, statusSeq, value, valueSeq });

const stored = (cells: Record<string, Record<string, StoredCell>>): BookkeepingState["stored"] =>
  new Map(
    Object.entries(cells).map(([recordId, byAttribute]) => [
      recordId,
      new Map(Object.entries(byAttribute)),
    ]),
  );

const state = (overrides: Partial<BookkeepingState> = {}): BookkeepingState => ({
  liveAttributeIds: new Set([NAME, NOTE, SCORE]),
  pendingClears: new Map(),
  stored: new Map(),
  tombstoned: new Set(),
  ...overrides,
});

const row = (id: string, values: Record<string, JsonValue>) => ({ id, values });

describe("bookkeeping plans", () => {
  test("P1 each part of a cell is written only over a lower seq; a value under a later mark keeps the mark", () => {
    const plan = at(
      updatedPlan(
        base("w-100"),
        [
          {
            cells: [valueCell("1", NOTE, "mine"), valueCell("1", SCORE, 5)],
            columns: [],
            recordId: "1",
          },
        ],
        { before: new Map(), rows: [row("1", {})] },
      ),
      100,
    );
    const resolved = resolvePlan(
      plan,
      state({
        stored: stored({
          "1": {
            // A later write set the value: this write's value doesn't land, and is listed as
            // superseded.
            [NOTE]: storedCell("later", 101),
            // A later status-only mark (running, at 120) over a value from before (99): the
            // value lands, the mark stays.
            [SCORE]: storedCell(1, 99, 120, "running"),
          },
        }),
      }),
    );
    assert.deepEqual(
      resolved.cells.map((written) => written.attributeId),
      [SCORE],
    );
    assert.deepEqual(resolved.events, [
      {
        announce: true,
        changes: [
          { after: "mine", attributeId: NOTE, superseded: true },
          { after: 5, attributeId: SCORE, before: 1 },
        ],
        recordId: "1",
      },
    ]);
    // Parts this very write set (a retry after an attempt that committed) are not set again,
    // and list no change: neither applied nor superseded.
    const again = resolvePlan(
      plan,
      state({
        stored: stored({ "1": { [NOTE]: storedCell("mine", 100), [SCORE]: storedCell(5, 100) } }),
      }),
    );
    assert.deepEqual(again.cells, []);
    assert.deepEqual(again.events, []);
  });

  test("P1 a status-only write sets the status part only, under a later value's mark or not", () => {
    const running = statusCell("1", NOTE, "running");
    const plan = at(enrichedPlan(base("w-200"), [running]), 200);
    const older = resolvePlan(
      plan,
      state({ stored: stored({ "1": { [NOTE]: storedCell("x", 150) } }) }),
    );
    assert.deepEqual(older.cells, [running], "written: status only, no value");
    assert.deepEqual(older.events, [], "running is no enrichment");
    // A value write ordered after the mark (201) booked first: the mark doesn't land.
    const newer = resolvePlan(
      plan,
      state({ stored: stored({ "1": { [NOTE]: storedCell("x", 201) } }) }),
    );
    assert.deepEqual(newer.cells, []);
    // A value write ordered before it (150) whose status a later mark (300) holds: no.
    const marked = resolvePlan(
      plan,
      state({ stored: stored({ "1": { [NOTE]: storedCell("x", 150, 300, "queued") } }) }),
    );
    assert.deepEqual(marked.cells, []);
  });

  test("P2 a clearing write's rule on the three row shapes: gone, value cleared, kept", () => {
    const create = at(
      createdPlan(
        base("w-500"),
        [
          {
            cells: [
              valueCell("1", NAME, "new"),
              valueCell("1", NOTE, "new"),
              valueCell("1", SCORE, 9),
            ],
            columns: [],
            recordId: "1",
          },
        ],
        true,
      ),
      500,
    );
    const resolved = resolvePlan(
      create,
      state({
        stored: stored({
          "1": {
            // Both parts below 500: the row is gone, the create's value lands, listed after null.
            [NAME]: storedCell("old", 400),
            // A value below 500 under a mark above it: the value is cleared, the mark kept, the
            // create's value lands (listed from null), its status doesn't.
            [NOTE]: storedCell("old", 400, 600, "running"),
            // Both above 500: a later write's, kept as is; the create lists its value as
            // superseded.
            [SCORE]: storedCell(1, 600),
          },
        }),
      }),
    );
    assert.deepEqual(resolved.cleared, ["1"]);
    assert.deepEqual(
      resolved.cells.map((written) => written.attributeId),
      [NAME, NOTE],
    );
    assert.deepEqual(resolved.events, [
      {
        announce: true,
        changes: [
          { after: "new", attributeId: NAME, before: null },
          { after: "new", attributeId: NOTE, before: null },
          { after: 9, attributeId: SCORE, superseded: true },
        ],
        recordId: "1",
      },
    ]);
    const kept = resolvePlan(
      at(
        createdPlan(
          base("w-501"),
          [{ cells: [valueCell("1", NOTE, "new")], columns: [], recordId: "1" }],
          false,
        ),
        500,
      ),
      state({ stored: stored({ "1": { [NOTE]: storedCell("old", 400) } }) }),
    );
    assert.deepEqual(kept.cleared, [], "a create that can't be proven new clears nothing");
    assert.deepEqual(kept.events[0]?.changes, [{ after: "new", attributeId: NOTE, before: null }]);
  });

  test("P3 updated and enriched events list the parts this write applied, and the values a later write superseded", () => {
    const enriched = at(
      enrichedPlan(base("w-600"), [
        valueCell("1", NOTE, "same"),
        valueCell("1", SCORE, 3),
        valueCell("2", NOTE, "new"),
        { ...statusCell("2", SCORE, "done") },
        valueCell("3", NOTE, "superseded"),
        valueCell("4", NOTE, "under a mark"),
      ]),
      600,
    );
    const resolved = resolvePlan(
      enriched,
      state({
        stored: stored({
          "1": { [NOTE]: storedCell("same", 10), [SCORE]: storedCell(3, 10, 10, "running") },
          "2": { [SCORE]: storedCell(9, 0, 10, "running") },
          "3": { [NOTE]: storedCell("user", 601) },
          // The value lands (below 600) but a later mark (700) keeps the status: listed, as a
          // done value this write applied.
          "4": { [NOTE]: storedCell("old", 10, 700, "running") },
        }),
      }),
    );
    assert.deepEqual(resolved.events, [
      // Both set as done: NOTE to the value it held, SCORE finishing (running → done).
      {
        announce: false,
        changes: [
          { after: "same", attributeId: NOTE, before: "same" },
          { after: 3, attributeId: SCORE, before: 3 },
        ],
        recordId: "1",
      },
      {
        announce: false,
        changes: [
          { after: "new", attributeId: NOTE, before: null },
          { after: 9, attributeId: SCORE, before: 9 },
        ],
        recordId: "2",
      },
      // A user's value at 601 replaced this enrichment's before it was recorded.
      {
        announce: false,
        changes: [{ after: "superseded", attributeId: NOTE, superseded: true }],
        recordId: "3",
      },
      {
        announce: false,
        changes: [{ after: "under a mark", attributeId: NOTE, before: "old" }],
        recordId: "4",
      },
    ]);
    const updated = resolvePlan(
      at(
        updatedPlan(
          base("w-601"),
          [{ cells: [valueCell("1", NOTE, "mine")], columns: [], recordId: "1" }],
          null,
        ),
        601,
      ),
      state({ stored: stored({ "1": { [NOTE]: storedCell("booked", 1000) } }) }),
    );
    assert.deepEqual(
      updated.events,
      [
        {
          announce: false,
          changes: [{ after: "mine", attributeId: NOTE, superseded: true }],
          recordId: "1",
        },
      ],
      "a value a later write set is listed as superseded: the update has its event, unannounced",
    );
    assert.deepEqual(updated.cells, [], "and doesn't land");
  });

  test("P3 a write setting the value a field holds is listed, unannounced: booked before a lower seq, it may still have changed it", () => {
    // NOTE holds "a" (seq 10). W1 (seq 20) sets "b" and books late; W2 (seq 30) sets "a" and books
    // first: in seq order the field went a → b → a, so W2 changed it, though what it finds stored
    // is its own value.
    const update = (writeId: string, seq: number, value: string) =>
      at(
        updatedPlan(
          base(writeId),
          [{ cells: [valueCell("1", NOTE, value)], columns: [], recordId: "1" }],
          null,
        ),
        seq,
      );
    const second = resolvePlan(
      update("w-30", 30, "a"),
      state({ stored: stored({ "1": { [NOTE]: storedCell("a", 10) } }) }),
    );
    assert.deepEqual(second.events, [
      { announce: false, changes: [{ after: "a", attributeId: NOTE, before: "a" }], recordId: "1" },
    ]);
    assert.deepEqual(
      second.cells.map((cell) => cell.value),
      ["a"],
    );
    const first = resolvePlan(
      update("w-20", 20, "b"),
      state({ stored: stored({ "1": { [NOTE]: storedCell("a", 30) } }) }),
    );
    assert.deepEqual(first.events, [
      {
        announce: false,
        changes: [{ after: "b", attributeId: NOTE, superseded: true }],
        recordId: "1",
      },
    ]);
    // A change the record shows is announced beside one it doesn't.
    const mixed = resolvePlan(
      at(
        updatedPlan(
          base("w-40"),
          [
            {
              cells: [valueCell("1", NOTE, "a"), valueCell("1", SCORE, 2)],
              columns: [],
              recordId: "1",
            },
          ],
          null,
        ),
        40,
      ),
      state({
        stored: stored({ "1": { [NOTE]: storedCell("a", 30), [SCORE]: storedCell(1, 30) } }),
      }),
    );
    assert.equal(mixed.events[0]?.announce, true);
    assert.equal(isShownChange({ after: "a", attributeId: NOTE, before: "a" }), false);
    assert.equal(isShownChange({ after: 2, attributeId: SCORE, before: 1 }), true);
    assert.equal(isShownChange({ after: 2, attributeId: SCORE, superseded: true }), false);
  });

  test("P5 a change is listed from what a clearing write ordered before it will leave, not from the record it ended", () => {
    // Record 1 was deleted (or created again) at 500, its intent still pending; its stored cells
    // are the earlier record's. Writes at 600 list their changes from the record as 500 leaves it.
    const pending = state({
      pendingClears: new Map([["1", 500]]),
      stored: stored({
        "1": {
          [NAME]: storedCell("set after the clear", 550),
          [NOTE]: storedCell("old record", 10),
          [SCORE]: storedCell(null, 0, 20, "done"),
        },
      }),
    });
    const update = resolvePlan(
      at(
        updatedPlan(
          base("w-650"),
          [
            {
              cells: [valueCell("1", NOTE, "new"), valueCell("1", NAME, "mine")],
              columns: [],
              recordId: "1",
            },
          ],
          null,
        ),
        600,
      ),
      pending,
    );
    assert.deepEqual(update.events, [
      {
        announce: true,
        changes: [
          { after: "new", attributeId: NOTE, before: null },
          { after: "mine", attributeId: NAME, before: "set after the clear" },
        ],
        recordId: "1",
      },
    ]);
    // A status-only "done" on a cell the earlier record had done is newly done on this one.
    const enriched = resolvePlan(
      at(enrichedPlan(base("w-651"), [statusCell("1", SCORE, "done")]), 600),
      pending,
    );
    assert.deepEqual(enriched.events, [
      {
        announce: false,
        changes: [{ after: null, attributeId: SCORE, before: null }],
        recordId: "1",
      },
    ]);
    // What lands is decided by the stored seqs alone: the pending clear removes only what is
    // below 500, not this write's parts.
    assert.deepEqual(
      update.cells.map((cell) => cell.attributeId),
      [NAME, NOTE].toSorted(),
    );
  });

  test("P4 events clear exactly for deletes and creates that made a new row", () => {
    const plans: [WritePlan, boolean][] = [
      [deletedPlan(base("d"), ["1"]), true],
      [createdPlan(base("c1"), [{ cells: [], columns: [], recordId: "1" }], true), true],
      [createdPlan(base("c2"), [{ cells: [], columns: [], recordId: "1" }], false), false],
      [updatedPlan(base("u"), [{ cells: [], columns: [], recordId: "1" }], null), false],
      [enrichedPlan(base("e"), [statusCell("1", NOTE, "queued")]), false],
      [commentPlan(base("m"), "1", "Hi"), false],
    ];
    assert.deepEqual(
      plans.map(([plan]) => clearsRecords(plan)),
      plans.map(([, clears]) => clears),
    );
  });

  test("a tombstoned record gets no cells, keeps its event, and reports its cells dropped", () => {
    const update = at(
      updatedPlan(
        base("w-300"),
        [
          {
            cells: [valueCell("1", NOTE, "gone")],
            columns: [{ attributeId: NAME, column: "name" }],
            recordId: "1",
          },
        ],
        { before: new Map([["1", row("1", { name: "Old" })]]), rows: [row("1", { name: "New" })] },
      ),
      300,
    );
    const resolved = resolvePlan(update, state({ tombstoned: new Set(["1"]) }));
    assert.deepEqual(resolved.cells, []);
    assert.deepEqual(resolved.dropped, [{ attributeId: NOTE, recordId: "1" }]);
    // Its event lands, unannounced: the record it changed is gone.
    assert.deepEqual(resolved.events, [
      {
        announce: false,
        changes: [{ after: "New", attributeId: NAME, before: "Old" }],
        recordId: "1",
      },
    ]);
    const create = at(
      createdPlan(
        base("w-301"),
        [
          {
            cells: [valueCell("2", NOTE, "gone too")],
            columns: [{ after: "Cy", attributeId: NAME }],
            recordId: "2",
          },
        ],
        true,
      ),
      301,
    );
    const created = resolvePlan(create, state({ tombstoned: new Set(["2"]) }));
    assert.deepEqual(created.cells, []);
    assert.deepEqual(created.dropped, [{ attributeId: NOTE, recordId: "2" }]);
    assert.deepEqual(created.events, [
      {
        announce: false,
        changes: [{ after: "Cy", attributeId: NAME, before: null }],
        recordId: "2",
      },
    ]);
    const deleted = resolvePlan(
      at(deletedPlan(base("w-302"), ["1", "2", "1"]), 302),
      state({ tombstoned: new Set(["1"]) }),
    );
    // Record 1 was created again after this delete: only record 2's deletion is announced.
    assert.deepEqual(deleted.events, [
      { announce: false, changes: [], recordId: "1" },
      { announce: true, changes: [], recordId: "2" },
    ]);
    assert.deepEqual(deleted.cleared, ["1", "2"], "a delete is never tombstoned");
    const comment = resolvePlan(
      at(commentPlan(base("w-303"), "1", "Hi"), 303),
      state({ tombstoned: new Set(["1"]) }),
    );
    assert.deepEqual(
      comment.events,
      [{ announce: false, changes: [], recordId: "1" }],
      "a comment always lands, never announced",
    );
  });

  test("repeated updates of a record merge into first before and last after", () => {
    const plan = updatedPlan(
      base("w-400"),
      [
        {
          cells: [valueCell("1", NOTE, "first")],
          columns: [{ attributeId: NAME, column: "name" }],
          recordId: "1",
        },
        { cells: [], columns: [{ attributeId: SCORE, column: "score" }], recordId: "2" },
        {
          cells: [valueCell("1", NOTE, "last")],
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
        ["1", [{ after: "C", attributeId: NAME, before: "A" }], [valueCell("1", NOTE, "last")]],
        ["2", [], []],
      ],
      "score 1 → 1 and 7 → 8 → 7 changed nothing",
    );
    const resolved = resolvePlan(at(plan, 400), state());
    assert.deepEqual(
      resolved.events.map((event) => event.recordId),
      ["1"],
      "one event per changed record",
    );
  });

  test("a later status-only write of a cell keeps the earlier write's value and provenance", () => {
    assert.deepEqual(
      mergeCellWrites([
        valueCell("1", NOTE, "x"),
        { ...statusCell("1", NOTE, "failed"), error: "boom" },
      ]),
      [{ ...valueCell("1", NOTE, "x"), error: "boom", status: "failed" }],
    );
  });

  test("NUL and lone surrogates in source values are cleaned, keys included", () => {
    const plan = updatedPlan(
      base("w-500"),
      [{ cells: [], columns: [{ attributeId: NAME, column: "doc" }], recordId: "1" }],
      {
        before: new Map([["1", row("1", { doc: { "k\u0000ey": ["a\u0000b", "\uD800"] } })]]),
        rows: [row("1", { doc: "plain\u0000" })],
      },
    );
    assert.deepEqual(plan.records[0]?.columnChanges, [
      { after: "plain", attributeId: NAME, before: { key: ["ab", "�"] } },
    ]);
  });

  test("locks: every record a plan books an event for; a plan over 64 locks its object only", () => {
    const small = updatedPlan(
      base("w-800"),
      [
        { cells: [], columns: [{ attributeId: NAME, column: "name" }], recordId: "1" },
        { cells: [valueCell("2", NOTE, "x")], columns: [], recordId: "2" },
      ],
      {
        before: new Map([["1", row("1", { name: "A" })]]),
        rows: [row("1", { name: "B" }), row("2", {})],
      },
    );
    assert.deepEqual(planLocks(small), { object: "shared", recordIds: ["1", "2"] });
    assert.deepEqual(
      planLocks(createdPlan(base("c"), [{ cells: [], columns: [], recordId: "9" }], false)),
      {
        object: "shared",
        recordIds: ["9"],
      },
    );
    assert.deepEqual(planLocks(deletedPlan(base("d"), ["7", "7", "8"])), {
      object: "shared",
      recordIds: ["7", "8"],
    });
    assert.deepEqual(planLocks(commentPlan(base("m"), "1", "Hi")), {
      object: "shared",
      recordIds: ["1"],
    });
    const ids = Array.from({ length: MAX_RECORD_LOCKS + 1 }, (_, index) => String(index));
    const big = enrichedPlan(
      base("w-801"),
      ids.map((id) => valueCell(id, NOTE, "x")),
    );
    assert.deepEqual(planLocks(big), { object: "exclusive", recordIds: [] });
  });

  test("cells and changes of attributes that are gone are dropped, not reported", () => {
    const plan = at(
      createdPlan(
        base("w-950"),
        [
          {
            cells: [valueCell("1", NOTE, "n"), valueCell("1", SCORE, 2)],
            columns: [{ after: "x", attributeId: NAME }],
            recordId: "1",
          },
        ],
        true,
      ),
      950,
    );
    const resolved = resolvePlan(plan, state({ liveAttributeIds: new Set([SCORE]) }));
    assert.deepEqual(
      resolved.cells.map((written) => written.attributeId),
      [SCORE],
    );
    assert.deepEqual(resolved.dropped, []);
    assert.deepEqual(resolved.events, [
      { announce: true, changes: [{ after: 2, attributeId: SCORE, before: null }], recordId: "1" },
    ]);
  });

  test("written counts the cells left holding a part of the write, not the cells it planned", () => {
    const plan = at(
      enrichedPlan(base("w-960"), [
        valueCell("over-a-lower-seq", NOTE, "answer"),
        valueCell("under-a-later-mark", NOTE, "answer"),
        valueCell("replaced", NOTE, "answer"),
        statusCell("marked-later", NOTE, "failed"),
        valueCell("written-by-an-unseen-attempt", NOTE, "answer"),
        valueCell("field-gone", SCORE, 1),
        valueCell("ended", NOTE, "answer"),
      ]),
      960,
    );
    const resolved = resolvePlan(
      plan,
      state({
        liveAttributeIds: new Set([NOTE]),
        stored: stored({
          "marked-later": { [NOTE]: storedCell("typed", 970) },
          "over-a-lower-seq": { [NOTE]: storedCell("old", 950) },
          replaced: { [NOTE]: storedCell("typed", 970) },
          "under-a-later-mark": { [NOTE]: storedCell("old", 950, 970, "running") },
          "written-by-an-unseen-attempt": { [NOTE]: storedCell("answer", 960) },
        }),
        tombstoned: new Set(["ended"]),
      }),
    );
    assert.equal(resolved.written, 3);
    assert.deepEqual(
      resolved.cells.map((cell) => cell.recordId),
      ["over-a-lower-seq", "under-a-later-mark"],
    );
    assert.deepEqual(resolved.dropped, [{ attributeId: NOTE, recordId: "ended" }]);
  });

  test("an intent's plan round-trips through JSON; a status-only cell has no value or provenance", () => {
    const plan = updatedPlan(
      base("00000000-0000-4000-8000-0000000000aa"),
      [
        {
          cells: [valueCell("1", NOTE, null), statusCell("1", SCORE, "queued")],
          columns: [{ attributeId: NAME, column: "name" }],
          recordId: "1",
        },
      ],
      { before: new Map([["1", row("1", { name: "A" })]]), rows: [row("1", { name: "B" })] },
    );
    assert.equal(hasSourcePart(plan), true);
    const asStored = JSON.stringify(plan);
    assert.deepEqual(intentPlanSchema.parse(JSON.parse(asStored)), plan);
    const cellsOnly = JSON.stringify(enrichedPlan(base("e"), []));
    assert.equal(
      intentPlanSchema.safeParse(JSON.parse(cellsOnly)).success,
      false,
      "only source writes leave intents",
    );
  });
});
