import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";

import type { ColumnPages } from "./move";
import { cardsOf, compareRows, moveCardInPages, withCard } from "./move";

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

  test("a snapshot taken before the move restores both columns", () => {
    const snapshot = { from: lead, to: won };
    const moved = moveCardInPages({ compare: null, from: lead, row: card("acme"), to: won });
    assert.notDeepEqual(moved, snapshot);
    // The columns' data are new objects: the snapshot is what they were.
    assert.deepEqual(ids(snapshot.from), [["acme", "globex"]]);
    assert.deepEqual(ids(snapshot.to), [["beta"], ["delta"]]);
    assert.equal(totalOf(snapshot.to), 2);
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
