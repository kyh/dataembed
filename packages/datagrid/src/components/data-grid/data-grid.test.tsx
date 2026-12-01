import assert from "node:assert/strict";

import type { ReadFailure } from "@repo/contract/failure";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "vitest";

import { useDataGrid } from "../../hooks/use-data-grid.ts";
import { ALL_ROWS_LOADED } from "../../lib/data-grid-rows-status.ts";
import type { GridRowsStatus } from "../../lib/data-grid-rows-status.ts";
import { DataGrid } from "./data-grid.tsx";

interface Row {
  id: string;
  name: string;
}

const ROWS: Row[] = [
  { id: "a", name: "Ada" },
  { id: "b", name: "Grace" },
];

const Grid = ({ rows, status }: { rows: Row[]; status: GridRowsStatus }) => {
  const grid = useDataGrid<Row>({
    columns: [{ accessorKey: "name", header: "Name", id: "name" }],
    data: rows,
    getRowId: (row) => row.id,
  });

  return <DataGrid {...grid} emptyState="No people yet." status={status} />;
};

const grid = (rows: Row[], status: GridRowsStatus) =>
  renderToStaticMarkup(<Grid rows={rows} status={status} />);

const OFFLINE: ReadFailure = {
  failure: { kind: "transient", message: "This couldn't load." },
  kind: "failed",
  retry: () => {},
};

const GONE: ReadFailure = {
  failure: { kind: "missing", message: "Not found" },
  kind: "unavailable",
};

const slot = (markup: string, name: string) => markup.includes(`data-slot="${name}"`);

describe("the grid's load status", () => {
  it("draws skeleton rows, busy, until the first page answers", () => {
    const markup = grid([], { kind: "loading" });
    assert.ok(slot(markup, "data-grid-skeleton-rows"));
    assert.match(markup, /aria-busy="true"/u);
    assert.ok(!slot(markup, "data-grid-empty"));
  });

  it("says why the first page failed, offering Try again only where it may help", () => {
    const failed = grid([], { kind: "failed", read: OFFLINE });
    assert.ok(slot(failed, "data-grid-failed"));
    assert.match(failed, /This couldn&#x27;t load\./u);
    assert.match(failed, /Try again/u);
    assert.ok(!slot(failed, "data-grid-empty"));

    const unavailable = grid([], { kind: "failed", read: GONE });
    assert.match(unavailable, /Not found/u);
    assert.doesNotMatch(unavailable, /Try again/u);
  });

  it("shows the empty state once every row is loaded and none came back", () => {
    const markup = grid([], ALL_ROWS_LOADED);
    assert.ok(slot(markup, "data-grid-empty"));
    assert.match(markup, /No people yet\./u);
    assert.doesNotMatch(markup, /aria-busy/u);
  });

  it("never calls rows empty while more pages remain", () => {
    const markup = grid([], { kind: "ready", more: { kind: "loading" }, total: null });
    assert.ok(!slot(markup, "data-grid-empty"));
    assert.ok(slot(markup, "data-grid-loading-more"));
  });

  it("dims the previous query's answer, busy, while a changed one loads", () => {
    const markup = grid([], { kind: "replacing", total: null });
    assert.match(markup, /aria-busy="true"/u);
    assert.match(markup, /data-slot="data-grid-empty" class="[^"]*opacity-60/u);
  });

  it("shows the next page loading, or why it failed, under the loaded rows", () => {
    const loading = grid(ROWS, { kind: "ready", more: { kind: "loading" }, total: null });
    assert.ok(slot(loading, "data-grid-loading-more"));
    assert.match(loading, /aria-busy="true"/u);

    const failed = grid(ROWS, {
      kind: "ready",
      more: { kind: "failed", read: OFFLINE },
      total: null,
    });

    assert.ok(slot(failed, "data-grid-more-failed"));
    assert.match(failed, /Couldn&#x27;t load more rows: This couldn&#x27;t load\./u);
    assert.match(failed, /Try again/u);
    assert.doesNotMatch(failed, /aria-busy/u);

    const available = grid(ROWS, {
      kind: "ready",
      more: { kind: "available", load: () => {} },
      total: null,
    });

    assert.ok(!slot(available, "data-grid-loading-more"));
    assert.ok(!slot(available, "data-grid-more-failed"));
  });
});
