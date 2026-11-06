import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { useDataGrid } from "../../hooks/use-data-grid";
import { DataGridRowCount } from "./data-grid-row-count";

interface CountProps {
  isLoading?: boolean;
  isTotalEstimate?: boolean;
  total?: number;
}

const NOUN = { one: "deal", other: "deals" };

const Count = ({ rows, ...props }: CountProps & { rows: { id: string }[] }) => {
  const { table } = useDataGrid({ columns: [], data: rows, getRowId: (row) => row.id });
  return <DataGridRowCount noun={NOUN} table={table} {...props} />;
};

const rowCount = (rows: { id: string }[], props: CountProps = {}) =>
  renderToStaticMarkup(<Count rows={rows} {...props} />);

const text = (markup: string) => markup.replaceAll(/<[^>]*>/gu, "");

describe("the row count", () => {
  it("says nothing until the list answers, in a live region that will announce it", () => {
    const markup = rowCount([], { isLoading: true });
    assert.equal(text(markup), "");
    assert.match(markup, /aria-live="polite"/u);
  });

  it("calls an answered list with no rows empty", () => {
    assert.equal(text(rowCount([])), "0 deals");
    assert.equal(text(rowCount([], { total: 0 })), "0 deals");
  });

  it("counts the loaded rows when there is no total", () => {
    assert.equal(text(rowCount([{ id: "a" }])), "1 deal");
  });

  it("sets the loaded rows against the total", () => {
    const rows = [{ id: "a" }, { id: "b" }];
    assert.equal(text(rowCount(rows, { total: 1200 })), "2 of 1,200 deals");
    assert.equal(text(rowCount(rows, { isTotalEstimate: true, total: 1200 })), "2 of ~1,200 deals");
  });
});
