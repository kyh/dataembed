import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { IDLE, showKanban, stepKanban } from "./kanban-drag";
import type {
  KanbanCardMove,
  KanbanColumns,
  KanbanEvent,
  KanbanOutcome,
  KanbanSession,
} from "./kanban-drag";

const itself = (id: string) => id;

const BOARD: KanbanColumns<string> = { lead: ["a", "b"], lost: [], won: ["c"] };

/** The events stepped in order: the session they leave, and each one's outcome. */
const run = (
  events: readonly KanbanEvent[],
  { from = IDLE, value = BOARD }: { from?: KanbanSession; value?: KanbanColumns<string> } = {},
) => {
  let session = from;
  const outcomes: (KanbanOutcome | null)[] = [];
  for (const event of events) {
    const { outcome, session: next } = stepKanban(session, event, value);
    session = next;
    outcomes.push(outcome);
  }
  return { last: outcomes.at(-1) ?? null, outcomes, session };
};

const movedOf = (outcome: KanbanOutcome | null): KanbanCardMove => {
  assert.ok(outcome?.kind === "moved", `expected a move, got ${outcome?.kind ?? "nothing"}`);
  return outcome.move;
};

const DROP_A_ON_WON: readonly KanbanEvent[] = [
  { card: "a", type: "pick" },
  { target: "won", type: "over" },
  { target: "won", type: "drop" },
];

describe("a held card", () => {
  test("over another column, by its id or one of its cards, shows at that column's end", () => {
    for (const target of ["won", "c"]) {
      const { last, session } = run([
        { card: "a", type: "pick" },
        { target, type: "over" },
      ]);
      assert.deepEqual(showKanban(session, BOARD, itself), {
        lead: ["b"],
        lost: [],
        won: ["c", "a"],
      });
      assert.deepEqual(last, { card: "a", column: "won", kind: "over" });
    }
    assert.deepEqual(BOARD, { lead: ["a", "b"], lost: [], won: ["c"] }, "value is untouched");
  });

  test("over a card of its own column leaves the board and the session as they were", () => {
    const held = run([{ card: "a", type: "pick" }]).session;
    const step = stepKanban(held, { target: "b", type: "over" }, BOARD);
    assert.equal(step.session, held);
    assert.deepEqual(step.outcome, { card: "a", column: "lead", kind: "over" });
    assert.deepEqual(showKanban(held, BOARD, itself), BOARD);
  });

  test("cancelled shows value again, and keeps what is landing", () => {
    const landing = run(DROP_A_ON_WON).session;
    const { last, session } = run(
      [{ card: "b", type: "pick" }, { target: "lost", type: "over" }, { type: "cancel" }],
      { from: landing },
    );
    assert.deepEqual(last, { card: "b", kind: "cancelled" });
    assert.equal(session.landing, landing.landing);
    assert.deepEqual(showKanban(session, BOARD, itself), {
      lead: ["b"],
      lost: [],
      won: ["c", "a"],
    });
  });

  test("the value changing mid-drag shows at once", () => {
    const held = run([
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
    ]).session;
    const refetched = { lead: ["a", "b", "d"], lost: ["e"], won: [] };
    assert.deepEqual(showKanban(held, refetched, itself), {
      lead: ["b", "d"],
      lost: ["e"],
      won: ["a"],
    });
  });
});

describe("a drop", () => {
  test("in its own column, even after hovering another, stays and lands nothing", () => {
    const { last, session } = run([
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
      { target: "lead", type: "over" },
      { target: "b", type: "drop" },
    ]);
    assert.deepEqual(last, { card: "a", column: "lead", kind: "stayed" });
    assert.deepEqual(session, IDLE);
  });

  test("on another column reports the move once and shows it there until settled", () => {
    const { outcomes, session } = run(DROP_A_ON_WON);
    const move = movedOf(outcomes.at(-1) ?? null);
    assert.deepEqual(move, { card: "a", from: "lead", to: "won" });
    assert.equal(outcomes.filter((outcome) => outcome?.kind === "moved").length, 1);
    assert.deepEqual(showKanban(session, BOARD, itself), {
      lead: ["b"],
      lost: [],
      won: ["c", "a"],
    });

    const settled = stepKanban(session, { move, type: "settled" }, BOARD);
    assert.equal(settled.outcome, null);
    assert.equal(showKanban(settled.session, BOARD, itself), BOARD);
  });

  test("goes by its target over a stale hover, and by the hover without a target", () => {
    const hovering: readonly KanbanEvent[] = [
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
    ];
    const onTarget = run([...hovering, { target: "lost", type: "drop" }]);
    assert.deepEqual(movedOf(onTarget.last), { card: "a", from: "lead", to: "lost" });
    const offEverything = run([...hovering, { target: null, type: "drop" }]);
    assert.deepEqual(movedOf(offEverything.last), { card: "a", from: "lead", to: "won" });
    const onItself = run([...hovering, { target: "a", type: "drop" }]);
    assert.deepEqual(movedOf(onItself.last), { card: "a", from: "lead", to: "won" });
  });

  test("of a card that left the value mid-drag is gone, and it no longer shows", () => {
    const held = run([
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
    ]).session;
    const without = { lead: ["b"], lost: [], won: ["c"] };
    assert.deepEqual(showKanban(held, without, itself), without);
    const step = stepKanban(held, { target: "c", type: "drop" }, without);
    assert.deepEqual(step.outcome, { card: "a", kind: "gone" });
    assert.deepEqual(step.session.landing, []);
  });

  test("on a column no longer in the value stays", () => {
    const held = run([
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
    ]).session;
    const step = stepKanban(held, { target: null, type: "drop" }, { lead: ["a", "b"], lost: [] });
    assert.deepEqual(step.outcome, { card: "a", column: "lead", kind: "stayed" });
    assert.deepEqual(step.session.landing, []);
  });
});

describe("a landing", () => {
  test("is forgotten once the value holds the card elsewhere, so a revert shows it back", () => {
    const { session } = run(DROP_A_ON_WON);
    const caughtUp = { lead: ["b"], lost: [], won: ["c", "a"] };
    const synced = stepKanban(session, { type: "synced" }, caughtUp).session;
    assert.deepEqual(synced.landing, []);
    assert.equal(showKanban(synced, BOARD, itself), BOARD, "a failed write's undo shows");
  });

  test("settling leaves another card's drag and its shown place alone", () => {
    const dropped = run(DROP_A_ON_WON);
    const move = movedOf(dropped.last);
    const holdingB = run(
      [
        { card: "b", type: "pick" },
        { target: "lost", type: "over" },
      ],
      { from: dropped.session },
    ).session;
    const settled = stepKanban(holdingB, { move, type: "settled" }, BOARD).session;
    assert.equal(settled.drag, holdingB.drag);
    assert.deepEqual(showKanban(settled, BOARD, itself), { lead: ["a"], lost: ["b"], won: ["c"] });
  });

  test("picked up again starts where it shows, and a third column keeps it through catch-up", () => {
    const first = run(DROP_A_ON_WON);
    const firstMove = movedOf(first.last);
    const second = run(
      [
        { card: "a", type: "pick" },
        { target: "lost", type: "over" },
        { target: "lost", type: "drop" },
      ],
      { from: first.session },
    );
    assert.deepEqual(second.outcomes[0], { card: "a", column: "won", kind: "picked" });
    assert.deepEqual(movedOf(second.last), { card: "a", from: "won", to: "lost" });
    assert.deepEqual(showKanban(second.session, BOARD, itself), {
      lead: ["b"],
      lost: ["a"],
      won: ["c"],
    });

    const caughtUp = { lead: ["b"], lost: [], won: ["c", "a"] };
    const synced = stepKanban(second.session, { type: "synced" }, caughtUp).session;
    assert.equal(synced.landing.length, 1);
    assert.deepEqual(showKanban(synced, caughtUp, itself), {
      lead: ["b"],
      lost: ["a"],
      won: ["c"],
    });
    const settled = stepKanban(synced, { move: firstMove, type: "settled" }, caughtUp);
    assert.equal(settled.session, synced, "the first landing is already forgotten");
  });

  test("picked up again and dropped where it shows stays, with no second report", () => {
    const first = run(DROP_A_ON_WON);
    const again = run(
      [
        { card: "a", type: "pick" },
        { target: "c", type: "drop" },
      ],
      { from: first.session },
    );
    assert.deepEqual(again.last, { card: "a", column: "won", kind: "stayed" });
    assert.equal(again.session.landing, first.session.landing);
  });
});

describe("a session", () => {
  test("refuses what its state doesn't take: the very session, and no outcome", () => {
    const refusedWhileIdle: readonly KanbanEvent[] = [
      { target: "won", type: "over" },
      { target: null, type: "drop" },
      { type: "cancel" },
      { card: "zz", type: "pick" },
      { card: "won", type: "pick" },
      { move: { card: "a", from: "lead", to: "won" }, type: "settled" },
      { type: "synced" },
    ];
    for (const event of refusedWhileIdle) {
      const step = stepKanban(IDLE, event, BOARD);
      assert.equal(step.session, IDLE, event.type);
      assert.equal(step.outcome, null, event.type);
    }
    const held = run([{ card: "a", type: "pick" }]).session;
    const pickWhileHolding = stepKanban(held, { card: "b", type: "pick" }, BOARD);
    assert.equal(pickWhileHolding.session, held);
    assert.equal(pickWhileHolding.outcome, null);
  });

  test("idle with nothing landing shows the value itself; shown boards keep its columns", () => {
    assert.equal(showKanban(IDLE, BOARD, itself), BOARD);
    const held = run([
      { card: "a", type: "pick" },
      { target: "won", type: "over" },
    ]).session;
    const shown = showKanban(held, BOARD, itself);
    assert.deepEqual(Object.keys(shown), Object.keys(BOARD));
    assert.deepEqual(Object.values(shown).flat().toSorted(), ["a", "b", "c"]);
  });
});
