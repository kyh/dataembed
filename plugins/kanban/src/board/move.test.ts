import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";

import type { ColumnPages } from "./move";
import { cardsOf, compareRows, moveCardInPages, undoCardMove, withCard } from "./move";

const card = (id: string, values: RecordRow["values"] = {}): RecordRow => ({
  cells: {},
  id,
  values: { name: id, ...values },
});

/** A column's loaded pages; `more` when the server has cards past them. */
const column = (pages: RecordRow[][], total: number | null, more = false): ColumnPages => ({
  pageParams: pages.map((_, index) => (index === 0 ? undefined : `cursor-${index}`)),
  pages: pages.map((rows, index) => ({
    nextCursor: index === pages.length - 1 && !more ? null : `cursor-${index + 1}`,
    referenceLabels: {},
    rows,
    total: index === 0 && total !== null ? { count: total, exact: true } : null,
  })),
});

/** The column with the server's next page loaded ("Load more"). */
const withNextPage = (data: ColumnPages | undefined, rows: RecordRow[]): ColumnPages | undefined =>
  data && {
    pageParams: [...data.pageParams, `cursor-${data.pages.length}`],
    pages: [...data.pages, { nextCursor: null, referenceLabels: {}, rows, total: null }],
  };

const ids = (data: ColumnPages | undefined) =>
  data?.pages.map((page) => page.rows.map((row) => row.id));
const totalOf = (data: ColumnPages | undefined) => data?.pages[0]?.total?.count;

describe("moveCardInPages", () => {
  const lead = column([[card("acme"), card("globex")]], 2);
  const won = column([[card("beta", { amount: 10 })], [card("delta", { amount: 50 })]], 2);

  test("moves a card out of one column and into the other, adjusting both totals", () => {
    const moved = moveCardInPages({
      compare: null,
      from: lead,
      row: card("globex", { stage: "won" }),
      to: won,
    });
    assert.deepEqual(ids(moved.from), [["acme"]]);
    assert.equal(totalOf(moved.from), 1);
    // Without the sorts' fields loaded, it lands first.
    assert.deepEqual(ids(moved.to), [["globex", "beta"], ["delta"]]);
    assert.equal(totalOf(moved.to), 3);
  });

  test("lands at its sorted place when the sorts' fields are loaded", () => {
    const moved = moveCardInPages({
      compare: compareRows([{ attributeId: "amount", direction: "asc" }]),
      from: lead,
      row: card("globex", { amount: 20 }),
      to: won,
    });
    assert.deepEqual(ids(moved.to), [["beta"], ["globex", "delta"]]);
    const last = moveCardInPages({
      compare: compareRows([{ attributeId: "amount", direction: "desc" }]),
      from: lead,
      row: card("globex", { amount: 5 }),
      to: won,
    });
    assert.deepEqual(ids(last.to), [["beta"], ["delta", "globex"]]);
  });

  test("sorts empty values last, as Postgres does", () => {
    const compare = compareRows([{ attributeId: "amount", direction: "asc" }]);
    assert.ok(compare(card("a", { amount: 1 }), card("b")) < 0);
    assert.ok(compare(card("a", { amount: null }), card("b", { amount: 3 })) > 0);
    assert.equal(compare(card("a"), card("b")), 0);
  });

  test("leaves a column it isn't in alone, and an unloaded one unloaded", () => {
    const moved = moveCardInPages({ compare: null, from: lead, row: card("zeta"), to: undefined });
    assert.equal(moved.from, lead);
    assert.equal(moved.to, undefined);
  });
});

describe("undoCardMove", () => {
  const lead = column([[card("acme"), card("globex")], [card("hooli")]], 3);
  const won = column([[card("beta")]], 1);
  const moveOut = (id: string) => {
    const { undo, ...moved } = moveCardInPages({
      compare: null,
      from: lead,
      row: card(id),
      to: won,
    });
    assert.ok(undo);
    return { moved, undo };
  };

  test("puts the card back at its place, on its page, with the card as it was", () => {
    const stored = column([[card("acme", { stage: "lead" })]], 1);
    const { undo, ...moved } = moveCardInPages({
      compare: null,
      from: stored,
      row: card("acme", { stage: "won" }),
      to: won,
    });
    assert.ok(undo);
    const undone = undoCardMove(moved, undo);
    assert.deepEqual(undone.from?.pages[0]?.rows, stored.pages[0]?.rows);

    const later = moveOut("hooli");
    const back = undoCardMove(later.moved, later.undo);
    assert.deepEqual(ids(back.from), [["acme", "globex"], ["hooli"]]);
    assert.deepEqual(ids(back.to), [["beta"]]);
    assert.equal(totalOf(back.from), 3);
    assert.equal(totalOf(back.to), 1);
  });

  test("takes out only its own card: what another move did since stays", () => {
    const first = moveOut("acme");
    const second = moveCardInPages({
      compare: null,
      from: first.moved.from,
      row: card("globex"),
      to: first.moved.to,
    });
    const undone = undoCardMove(second, first.undo);
    assert.deepEqual(ids(undone.from), [["acme"], ["hooli"]]);
    assert.deepEqual(ids(undone.to), [["globex", "beta"]]);
  });

  test("leaves a card that left the column the move put it in", () => {
    const { moved, undo } = moveOut("acme");
    const lost = column([[]], 0);
    const later = moveCardInPages({ compare: null, from: moved.to, row: card("acme"), to: lost });
    const undone = undoCardMove({ from: moved.from, to: later.from }, undo);
    assert.equal(undone.from, moved.from);
    assert.equal(undone.to, later.from);
  });

  test("shows no card twice when a read brought it back meanwhile", () => {
    const { moved, undo } = moveOut("acme");
    const undone = undoCardMove({ from: lead, to: moved.to }, undo);
    assert.deepEqual(ids(undone.from), [["acme", "globex"], ["hooli"]]);
    assert.equal(totalOf(undone.from), 3);
  });

  test("touches nothing of a column that wasn't loaded", () => {
    const { undo, ...moved } = moveCardInPages({
      compare: null,
      from: lead,
      row: card("acme"),
      to: undefined,
    });
    assert.ok(undo);
    assert.equal(undoCardMove(moved, undo).to, undefined);
    const loaded = column([[card("beta")]], 1);
    assert.equal(totalOf(undoCardMove({ from: moved.from, to: loaded }, undo).to), 1);
  });
});

describe("a column with more cards on the server than it loaded", () => {
  const lead = column([[card("acme"), card("globex")]], 2);
  const won = column([[card("beta", { amount: 10 }), card("delta", { amount: 50 })]], 30, true);
  const byAmount = compareRows([{ attributeId: "amount", direction: "asc" }]);

  test("a card moved in shows once after its next page brings the card again", () => {
    // Without the sorts' fields loaded the card lands first, though the server pages it later.
    const moved = moveCardInPages({ compare: null, from: lead, row: card("globex"), to: won });
    const loaded = withNextPage(moved.to, [card("epsilon"), card("globex"), card("zeta")]);
    assert.deepEqual(
      cardsOf(loaded).map((row) => row.id),
      ["globex", "beta", "delta", "epsilon", "zeta"],
    );
    assert.equal(totalOf(loaded), 31);
  });

  test("a card added shows once after its next page brings the card again", () => {
    const added = withCard(won, card("new"), null);
    assert.deepEqual(
      cardsOf(withNextPage(added, [card("new"), card("zeta")])).map((row) => row.id),
      ["new", "beta", "delta", "zeta"],
    );
  });

  test("a card that sorts past every loaded card waits for the page that holds it", () => {
    const moved = moveCardInPages({
      compare: byAmount,
      from: lead,
      row: card("globex", { amount: 90 }),
      to: won,
    });
    assert.deepEqual(ids(moved.to), [["beta", "delta"]]);
    assert.equal(totalOf(moved.to), 31, "its count has it");
    const loaded = withNextPage(moved.to, [card("eta", { amount: 60 }), card("globex")]);
    assert.deepEqual(
      cardsOf(loaded).map((row) => row.id),
      ["beta", "delta", "eta", "globex"],
    );
  });

  test("one that ties with the last loaded card stays in view, after it", () => {
    // The server breaks the tie by key, which the board can't compare: the card may already be
    // behind the column's cursor, so it shows, and a next page bringing it again shows it once.
    const moved = moveCardInPages({
      compare: byAmount,
      from: lead,
      row: card("globex", { amount: 50 }),
      to: won,
    });
    assert.deepEqual(ids(moved.to), [["beta", "delta", "globex"]]);
  });
});
