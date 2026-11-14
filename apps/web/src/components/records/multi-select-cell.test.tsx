import { click, mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { useState } from "react";
import { Subscribe } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { MultiSelectCell } from "@repo/datagrid/components/data-grid/cells/multi-select-cell";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";

interface Row {
  id: string;
  tags: JsonValue;
}

const COLUMNS: ColumnDef<DataGridFeatures, Row>[] = [
  {
    accessorFn: (row) => row.tags,
    id: "tags",
    meta: {
      cell: {
        options: [
          { label: "Alpha", value: "a" },
          { label: "Beta", value: "b" },
          { label: "Gamma", value: "c" },
        ],
        variant: "multi-select",
      },
      label: "Tags",
    },
  },
];

/** One focused multi-select cell holding Alpha, its writes applied as a page applies them. */
const Cell = ({ onWrite }: { onWrite: (updates: CellUpdate[]) => void }) => {
  const [rows, setRows] = useState<Row[]>([{ id: "r1", tags: ["a"] }]);
  const { table } = useDataGrid<Row>({
    columns: COLUMNS,
    data: rows,
    getRowId: (row) => row.id,
    onCellsUpdate: (updates) => {
      onWrite(updates);
      setRows((previous) =>
        previous.map((row) => {
          const update = updates.find((candidate) => candidate.rowId === row.id);
          return update ? { ...row, tags: update.value } : row;
        }),
      );
    },
  });
  return (
    <Subscribe source={table.store} selector={(state) => state.editSession?.seed ?? null}>
      {(seed) => {
        const cell = table.getCoreRowModel().rowsById.r1?.getAllCellsByColumnId().tags;
        return cell ? (
          <MultiSelectCell
            cell={cell}
            columnIndex={0}
            focus={seed ? { kind: "editing", seed } : { kind: "focused" }}
            isSelected={false}
            readOnly={false}
            rowHeight="short"
            width={200}
          />
        ) : null;
      }}
    </Subscribe>
  );
};

const option = (label: string) =>
  [...document.querySelectorAll("[cmdk-item]")].find((item) => item.textContent === label);

/** Presses a key where focus is, as a person would. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  settled(() => {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, ...init }));
  });

const pressOutside = () =>
  settled(() => {
    for (const type of ["pointerdown", "mousedown", "click"]) {
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  });

/** The cell with its editor open, and every write it made. */
const openEditor = async (t: TestContext) => {
  const writes: CellUpdate[][] = [];
  const page = await mount(<Cell onWrite={(updates) => writes.push(updates)} />);
  document.body.append(page.container);
  t.after(async () => {
    await page.unmount();
    page.container.remove();
  });
  const wrapper = page.container.querySelector('[data-slot="data-grid-cell-wrapper"]');
  assert.ok(wrapper instanceof HTMLElement, "the cell");
  wrapper.focus();
  await press("Enter");
  assert.ok(option("Beta"), "Enter opens the editor");
  return writes;
};

const TAGS = (value: string[]): CellUpdate[] => [{ columnId: "tags", rowId: "r1", value }];

describe("a multi-select cell", () => {
  test("saves its toggles together, once, when the editor closes", async (t) => {
    const writes = await openEditor(t);
    await click(option("Beta"));
    await click(option("Gamma"));
    assert.deepEqual(writes, [], "nothing is written while the editor is open");
    await pressOutside();
    assert.deepEqual(writes, [TAGS(["a", "b", "c"])]);
    assert.equal(option("Beta"), undefined, "the editor closed");
  });

  test("saves on Ctrl+Enter and on Tab; Enter alone toggles the highlighted option", async (t) => {
    const byShortcut = await openEditor(t);
    await click(option("Beta"));
    await press("Enter", { ctrlKey: true });
    assert.deepEqual(byShortcut, [TAGS(["a", "b"])]);

    const byTab = await openEditor(t);
    await press("Enter");
    assert.ok(option("Beta"), "the editor stays open");
    await press("Tab");
    assert.deepEqual(byTab, [TAGS([])], "Enter unticked Alpha, the first option");
  });

  test("discards its toggles on Escape", async (t) => {
    const writes = await openEditor(t);
    await click(option("Beta"));
    await press("Escape");
    assert.equal(option("Beta"), undefined, "the editor closed");
    assert.deepEqual(writes, []);
  });

  test("reopened while its popup still fades out, starts again from the stored tags", async (t) => {
    // happy-dom runs no animations; a browser keeps the popup mounted until its exit one ends.
    const fading = { finished: Promise.withResolvers<never>().promise };
    t.mock.method(Element.prototype, "getAnimations", () => [fading]);
    const writes = await openEditor(t);
    await click(option("Beta"));
    await press("Escape");
    assert.ok(option("Beta"), "the popup is still mounted");
    const wrapper = document.querySelector('[data-slot="data-grid-cell-wrapper"]');
    assert.ok(wrapper instanceof HTMLElement, "the cell");
    wrapper.focus();
    await press("Enter");
    const beta = option("Beta");
    assert.ok(beta instanceof HTMLElement, "the editor reopened");
    assert.equal(beta.dataset.checked, "false", "the discarded tag");
    await click(option("Gamma"));
    await pressOutside();
    assert.deepEqual(writes, [TAGS(["a", "c"])]);
  });

  test("writes nothing when the tags end as they were", async (t) => {
    const writes = await openEditor(t);
    await click(option("Beta"));
    await click(option("Beta"));
    await pressOutside();
    assert.deepEqual(writes, []);
  });
});
