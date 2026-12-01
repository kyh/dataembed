import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { CrmRecord } from "@repo/contract/record/record-schema";

import type { ColumnPages } from "./move.ts";
import { cardsOf, compareRows, moveCardInPages, undoCardMove, withCard } from "./move.ts";

const card: (id: string, values?: CrmRecord["values"]) => CrmRecord = (
  id: string,
  values: CrmRecord["values"] = {},
) => ({
  id,
  values: { name: id, ...values },
});

const column: (pages: CrmRecord[][], total: number | null, more?: boolean) => ColumnPages = (
  pages: CrmRecord[][],
  total: number | null,
  more = false,
) => ({
  pageParams: pages.map((_, index) => (index === 0 ? undefined : `cursor-${index}`)),
  pages: pages.map((records, index) => ({
    nextCursor: index === pages.length - 1 && !more ? null : `cursor-${index + 1}`,
    records,
    referenceLabels: {},
    total: index === 0 && total !== null ? { count: total, kind: "exact" } : null,
  })),
});

const withNextPage: (
  data: ColumnPages | undefined,
  records: CrmRecord[],
) => ColumnPages | undefined = (data: ColumnPages | undefined, records: CrmRecord[]) =>
  data && {
    pageParams: [...data.pageParams, `cursor-${data.pages.length}`],
    pages: [...data.pages, { nextCursor: null, records, referenceLabels: {}, total: null }],
  };

const ids = (data: ColumnPages | undefined) =>
  data?.pages.map((page) => page.records.map((row) => row.id));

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
    assert.deepEqual(ids(moved.to), [["globex", "beta"], ["delta"]]);
    assert.equal(totalOf(moved.to), 3);
  });

  test("lands at its sorted place when the sorts' fields are loaded", () => {
    const moved = moveCardInPages({
      compare: compareRows([{ field: "amount", direction: "asc" }]),
      from: lead,
      row: card("globex", { amount: 20 }),
      to: won,
    });

    assert.deepEqual(ids(moved.to), [["beta"], ["globex", "delta"]]);

    const last = moveCardInPages({
      compare: compareRows([{ field: "amount", direction: "desc" }]),
      from: lead,
      row: card("globex", { amount: 5 }),
      to: won,
    });

    assert.deepEqual(ids(last.to), [["beta"], ["delta", "globex"]]);
  });

  test("sorts empty values last, as Postgres does", () => {
    const compare = compareRows([{ field: "amount", direction: "asc" }]);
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
    assert.deepEqual(undone.from?.pages[0]?.records, stored.pages[0]?.records);

    const later = moveOut("hooli");
    const back = undoCardMove(later.moved, later.undo);
    assert.deepEqual(ids(back.from), [["acme", "globex"], ["hooli"]]);
    assert.deepEqual(ids(back.to), [["beta"]]);
    assert.equal(totalOf(back.from), 3);
    assert.equal(totalOf(back.to), 1);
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
  const byAmount = compareRows([{ field: "amount", direction: "asc" }]);

  test("a card moved in shows once after its next page brings the card again", () => {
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
    const moved = moveCardInPages({
      compare: byAmount,
      from: lead,
      row: card("globex", { amount: 50 }),
      to: won,
    });

    assert.deepEqual(ids(moved.to), [["beta", "delta", "globex"]]);
  });
});
