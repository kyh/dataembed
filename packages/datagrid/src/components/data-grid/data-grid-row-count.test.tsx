import assert from "node:assert/strict";

import type { RecordTotal } from "@repo/contract/record/record-schema";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "vitest";

import { useDataGrid } from "../../hooks/use-data-grid.ts";
import { ALL_ROWS_LOADED } from "../../lib/data-grid-rows-status.ts";
import type { GridRowsStatus, MoreRows } from "../../lib/data-grid-rows-status.ts";
import { DataGridRowCount } from "./data-grid-row-count.tsx";

const NOUN = { one: "deal", other: "deals" };

type ExactCount = React.ComponentProps<typeof DataGridRowCount>["exactCount"];

type Noun = React.ComponentProps<typeof DataGridRowCount>["noun"];

const Count = ({
  exactCount,
  noun,
  rows,
  status,
}: {
  exactCount?: ExactCount;
  noun: Noun;
  rows: { id: string }[];
  status: GridRowsStatus;
}) => {
  const { table } = useDataGrid({ columns: [], data: rows, getRowId: (row) => row.id });

  return <DataGridRowCount exactCount={exactCount} noun={noun} status={status} table={table} />;
};

const rowCount = (
  rows: { id: string }[],
  status: GridRowsStatus,
  exactCount?: ExactCount,
  noun: Noun = NOUN,
) =>
  renderToStaticMarkup(<Count exactCount={exactCount} noun={noun} rows={rows} status={status} />);

const text = (markup: string) => markup.replaceAll(/<[^>]*>/gu, "");

const NO_MORE: MoreRows = { kind: "none" };

const ready = (total: RecordTotal | null, more: MoreRows = NO_MORE) =>
  ({
    kind: "ready",
    more,
    total,
  }) satisfies GridRowsStatus;

const TWO = [{ id: "a" }, { id: "b" }];

describe("the row count", () => {
  it("says nothing until the rows load, in a live region that will announce them", () => {
    const loading = rowCount([], { kind: "loading" });
    assert.equal(text(loading), "");
    assert.match(loading, /aria-live="polite"/u);

    const failed = rowCount([], {
      kind: "failed",
      read: { failure: { kind: "missing", message: "Gone" }, kind: "unavailable" },
    });

    assert.equal(text(failed), "");
  });

  it("calls a loaded list with no rows empty", () => {
    assert.equal(text(rowCount([], ALL_ROWS_LOADED)), "0 deals");
    assert.equal(text(rowCount([], ready({ count: 0, kind: "exact" }))), "0 deals");
  });

  it("counts the rows in hand when there is no total", () => {
    assert.equal(text(rowCount([{ id: "a" }], ALL_ROWS_LOADED)), "1 deal");
  });

  it("marks a count without a total as partial while pages remain", () => {
    assert.equal(
      text(rowCount(TWO, ready(null, { kind: "available", load: () => {} }))),
      "2+ deals",
    );
    assert.equal(text(rowCount(TWO, ready(null, { kind: "loading" }))), "2+ deals");
  });

  it("sets the loaded rows against the total", () => {
    assert.equal(text(rowCount(TWO, ready({ count: 1200, kind: "exact" }))), "2 of 1,200 deals");
    assert.equal(
      text(rowCount(TWO, ready({ count: 10_000, kind: "at_least" }))),
      "2 of 10,000+ deals",
    );
  });

  it("leaves the noun out where the page already names the rows", () => {
    assert.equal(
      text(rowCount(TWO, ready({ count: 1200, kind: "exact" }), undefined, null)),
      "2 of 1,200",
    );
    assert.equal(
      text(rowCount(TWO, ready(null, { kind: "available", load: () => {} }), undefined, null)),
      "2+",
    );
  });

  it("keeps the previous query's count while a changed one loads", () => {
    const replacing: GridRowsStatus = { kind: "replacing", total: { count: 2, kind: "exact" } };
    assert.equal(text(rowCount(TWO, replacing)), "2 deals");
  });

  it("offers an exact count for an estimate or a floor, never for an exact total", () => {
    const offer = { counting: false, failed: false, onCount: () => {} };
    const estimate = rowCount(TWO, ready({ count: 1200, kind: "estimate" }), offer);
    assert.match(estimate, /<button[^>]*title="Count exactly"[^>]*>2 of ~1,200 deals<\/button>/u);
    assert.match(rowCount(TWO, ready({ count: 10_000, kind: "at_least" }), offer), /<button/u);
    assert.doesNotMatch(rowCount(TWO, ready({ count: 2, kind: "exact" }), offer), /<button/u);
    assert.doesNotMatch(rowCount(TWO, ready({ count: 1200, kind: "estimate" })), /<button/u);
    assert.equal(
      text(rowCount(TWO, ready({ count: 1200, kind: "estimate" }), { ...offer, counting: true })),
      "2 of ~1,200 deals · counting…",
    );
  });
});
