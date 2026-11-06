import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";

import type { ColumnPages } from "./move";
import { compareRows, moveCardInPages } from "./move";

const card = (id: string, values: RecordRow["values"] = {}): RecordRow => ({
  cells: {},
  id,
  values: { name: id, ...values },
});

const column = (pages: RecordRow[][], total: number | null): ColumnPages => ({
  pageParams: pages.map((_, index) => (index === 0 ? undefined : `cursor-${index}`)),
  pages: pages.map((rows, index) => ({
    nextCursor: index === pages.length - 1 ? null : `cursor-${index + 1}`,
    referenceLabels: {},
    rows,
    total: index === 0 && total !== null ? { count: total, exact: true } : null,
  })),
});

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
