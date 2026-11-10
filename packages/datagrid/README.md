# @repo/datagrid

A spreadsheet-style, virtualized data grid for record views: a vendored port of
[tablecn](https://github.com/sadmann7/tablecn)'s Base UI data grid, rebuilt on TanStack Table v9
custom features and wired to the `@repo/contract` CRM types (`JsonValue` cell values,
`FilterGroup` / `SortItem`, `ViewColumn`, `RowHeight`, select option colors).

It is built for server-driven data: rows are keyed by a stable id, sorting and filtering happen on
the server, pages load as you scroll, and every cell write goes out through one callback.

## Setup

Render the grid from client components only. Tailwind cannot see this package through the
`node_modules` symlink, so an app that renders the grid imports its source list after the UI
globals:

```css
@import "@repo/ui/globals.css";
@import "@repo/datagrid/styles.css";
```

Sonner toasts (copy / paste / clear notices) need a `<Toaster />` from
`@repo/ui/components/sonner` somewhere on the page.

## Usage

```tsx
"use client";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import { activeFilterGroup } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { RowHeight, ViewColumn } from "@repo/contract/crm/view-schema";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridRowCount } from "@repo/datagrid/components/data-grid/data-grid-row-count";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { getDataGridSelectColumn } from "@repo/datagrid/components/data-grid/data-grid-select-column";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { CellUpdate } from "@repo/datagrid/lib/data-grid-types";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { getGridColumnLayout, getSortingState, getSortItems } from "@repo/datagrid/lib/view-layout";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { DropdownMenuItem } from "@repo/ui/components/dropdown-menu";
import { functionalUpdate } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";
import * as React from "react";

interface RecordRow {
  id: string;
  values: Record<string, JsonValue>;
}

const STAGES = [
  { color: "blue" as const, label: "Qualified", value: "qualified" },
  { color: "green" as const, label: "Won", value: "won" },
];

// The same attributes drive the filter and sort menus (ids are attribute ids).
const FIELDS: FilterField[] = [
  { id: "name", label: "Name", variant: "text" },
  { id: "arr", label: "ARR", variant: "number" },
  { id: "stage", label: "Stage", options: STAGES, variant: "select" },
];

export const RecordsGrid = ({ savedColumns }: { savedColumns: ViewColumn[] }) => {
  const [filter, setFilter] = React.useState<FilterGroup>({ conditions: [], join: "and" });
  const [sorts, setSorts] = React.useState<SortItem[]>([]);
  const [rowHeight, setRowHeight] = React.useState<RowHeight>("short");
  const [layout, setLayout] = React.useState(() => getGridColumnLayout(savedColumns));

  // Your query: send activeFilterGroup(filter) + sorts, page with a cursor, and answer its
  // load as a GridRowsStatus (the app's `rowsStatusOf` maps an infinite query).
  const { rows, status, updateCells } = useRecordsQuery({
    filter: activeFilterGroup(filter),
    sorts,
  });

  const columns = React.useMemo<ColumnDef<DataGridFeatures, RecordRow>[]>(
    () => [
      getDataGridSelectColumn({ showRowNumbers: true }),
      {
        accessorFn: (row) => row.values.name,
        id: "name",
        meta: { cell: { variant: "short-text" }, label: "Name" },
      },
      {
        accessorFn: (row) => row.values.arr,
        id: "arr",
        meta: {
          cell: { formatOptions: { currency: "USD", style: "currency" }, variant: "number" },
          label: "ARR",
        },
      },
      {
        accessorFn: (row) => row.values.stage,
        id: "stage",
        meta: { cell: { options: STAGES, variant: "select" }, label: "Stage" },
      },
      // A custom cell: no `meta.cell`, its own `cell` renderer (read-only unless
      // `enableCellEditing: true`; then it shows its editor while `cell.getEditSession()` is
      // set and ends with `cell.endEdit({ kind: "pick", value })` or `cell.endEdit(CANCEL)`).
      {
        accessorFn: (row) => row.values.company,
        cell: ({ getValue }) => <RelationChip value={getValue()} />,
        id: "company",
        meta: { label: "Company" },
      },
      // A utility column (no data): out of cell selection, navigation and keyboard reordering.
      {
        cell: ({ row }) => <OpenRecordLink recordId={row.id} />,
        enableCellSelection: false,
        enableHiding: false,
        enableOrdering: false,
        enableSorting: false,
        header: () => <span className="sr-only">Open</span>,
        id: "open",
        size: 32,
      },
    ],
    [],
  );

  const sorting = React.useMemo(() => getSortingState(sorts), [sorts]);

  const grid = useDataGrid({
    columns,
    data: rows,
    enablePaste: true,
    getRowId: (row) => row.id,
    // The server sorts; header-menu sorts flow into the same SortItem[] state.
    manualSorting: true,
    // Persist edits (edit, paste, fill, clear, cut). Update the cache
    // optimistically so the grid shows the new value right away.
    onCellsUpdate: (updates: CellUpdate[]) => updateCells(updates),
    onColumnOrderChange: (updater) =>
      setLayout((l) => ({ ...l, columnOrder: functionalUpdate(updater, l.columnOrder) })),
    onColumnPinningChange: (updater) =>
      setLayout((l) => ({ ...l, columnPinning: functionalUpdate(updater, l.columnPinning) })),
    onColumnSizingChange: (updater) =>
      setLayout((l) => ({ ...l, columnSizing: functionalUpdate(updater, l.columnSizing) })),
    onColumnVisibilityChange: (updater) =>
      setLayout((l) => ({
        ...l,
        columnVisibility: functionalUpdate(updater, l.columnVisibility),
      })),
    onRowAdd: async () => {
      const record = await createRecord();
      return { columnId: "name", rowId: record.id };
    },
    onRowHeightChange: (updater) => setRowHeight((h) => functionalUpdate(updater, h)),
    onRowsDelete: async (rowIds) => {
      await deleteRecords(rowIds);
      return "deleted";
    },
    onSortingChange: (updater) => setSorts(getSortItems(functionalUpdate(updater, sorting))),
    state: { ...layout, rowHeight, sorting },
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <DataGridFilterMenu fields={FIELDS} value={filter} onChange={setFilter} />
        <DataGridSortMenu fields={FIELDS} value={sorts} onChange={setSorts} />
        <DataGridRowHeightMenu table={grid.table} />
        <DataGridViewMenu table={grid.table} />
        <DataGridRowCount table={grid.table} status={status} className="ms-auto" />
      </div>
      <DataGrid
        {...grid}
        height={640}
        status={status}
        emptyState="No records match these filters."
        renderColumnMenuItems={(column) => (
          <DropdownMenuItem onClick={() => openFieldEditor(column.id)}>Edit field</DropdownMenuItem>
        )}
      />
      <DataGridActionBar table={grid.table}>
        {(rowIds) => (
          <ActionBarItem onClick={() => grid.table.deleteRows([...rowIds])}>Delete</ActionBarItem>
        )}
      </DataGridActionBar>
    </div>
  );
};
```

Persist the layout back to the view with `getViewColumns(layout, attributeIds)` and
`sorts` as-is.

## Contracts

- **Row ids.** `getRowId` is required. Edits, selection and focus are keyed by
  row id and column id, never by index, so server re-sorts and refetches can't misplace them.
- **Values.** Data column accessors return JSON values (`RecordRow.values[attributeId]`);
  `undefined` means "no value". Writes are `JsonValue`: text and URLs are strings, numbers are
  numbers, checkboxes booleans, select an option value, multi-select a string array, dates
  `"YYYY-MM-DD"` (ISO instants for `withTime` date cells). Cleared cells become `null` (`false`
  for checkbox, `[]` for multi-select).
- **Writes.** Every write (typing, paste, fill, clear, cut) calls
  `onCellsUpdate(updates)` once per user action with only the cells that changed. The grid does
  not keep its own copy of the data: update `data` (optimistically) or the edit reverts on the
  next render. Without `onCellsUpdate`, or with `readOnly`, the grid is read-only: no edits or
  row adds. Selection and copy still work, and so do row deletes, which `onRowsDelete` grants on
  its own.
- **Row adds.** `onRowAdd` adds one row: the footer's "Add row", Shift+Enter, or an outside Add
  button through `table.addRow()` (with `table.getRowAddStatus()` for its state). One add runs at
  a time: presses while it runs are ignored (a held key adds one row), and the footer and the
  paste dialog show it's busy. Focus lands in the new row (in the handler's column, or the column
  Shift+Enter was pressed in) unless the person moved it or opened an editor meanwhile; a `null`
  or throwing handler keeps focus put. `onRowsAdd(count)` adds the rows a paste needs beyond the
  loaded ones, in one call, holding the same add, and resolves with the ids of the rows it added;
  without it a paste stops at the last loaded row. A paste fills the rows below the focused cell,
  so put those rows after the last loaded row. `maxRowsAdd` caps one paste, and the paste dialog
  says what won't fit.
- **Clipboard.** Copy, cut and paste read and write TSV through the `clipboard` option
  (`navigator.clipboard` by default). A cut is marked (`data-cut` on its cells) until a paste,
  copy, clear or Escape. Pasting the cut's own text moves it, clearing only source cells that are
  unchanged since the cut and weren't pasted over; any other text pastes as a copy. A paste that
  needs rows asks first (`table.atoms.paste` is `confirming`), adds them once
  (`table.confirmPaste(choice)` is refused unless the dialog is asking), and backs out with
  `table.cancelPaste()` at any point; a backed-out paste writes nothing.
- **Row deletes.** `onRowsDelete(rowIds, rows)` confirms, deletes and reports its own failure,
  then answers `"deleted"` or `"kept"`. Only `"deleted"` drops the selection and the focus on
  them; a throw keeps the rows and shows an error notice. Every delete goes through it:
  Ctrl/Cmd+Backspace, the context menu and an action bar's `table.deleteRows(rowIds)`, which
  deletes only loaded rows.
- **Read-only per column.** `enableCellEditing: false` on a column def. Custom cells are
  read-only unless `enableCellEditing: true`. Paste skips custom cells.
- **Undo/redo.** The grid keeps no history: Ctrl/Cmd+Z calls `onUndo`, Ctrl/Cmd+Shift+Z and
  Ctrl/Cmd+Y call `onRedo`, on an editable grid, and do nothing without them. Undo is the
  caller's, so it can refuse a value changed since (the app's goes through `activity.undo`); a
  grid that replayed old values would overwrite it.
- **Server mode.** Pass `manualSorting: true` so the grid never sorts locally; filtering and
  search always happen outside the grid (it has no filter or search feature, and Ctrl/Cmd+F is
  the browser's).
- **Load status.** `status` (`lib/data-grid-rows-status`) is the grid's and the row count's one
  load input: `loading` (skeleton rows), `failed` (why, with Try again only for a retryable
  failure), `replacing` (the previous query's rows, dimmed, never paged) or `ready` with `more`:
  `none`, `available` (the grid calls `load` once per set of loaded rows as the viewport nears the
  last one), `loading` or `failed` (retried only by its Try again). The empty state shows only
  when `ready` with no more pages and no rows. Rows already in hand pass `ALL_ROWS_LOADED`.
- **Left to right.** The grid lays out and navigates left to right only, on any page: its
  wrapper sets `dir="ltr"`, and it takes no direction option.
- **Selection.** The grid owns it, and it is one of three kinds: `none` (a lone focused cell),
  `cells` (ranges) or `rows` (checked rows, which win over any ranges). Read it with
  `table.getSelection()` or `useSelectedRowIds(table)` (`hooks/use-data-grid-selection`), and
  change it only with `table.select(event)` (`lib/data-grid-selection.ts` names the events). What
  `table.getIsSelected(rowId, columnId?)` highlights is what copy, cut, clear, fill and row
  deletes act on. Only loaded rows count: a checked row that leaves `data` drops out. Checked rows
  survive focus leaving the grid (a click outside it, a header); Escape, a plain click or the
  action bar's close clears them. The action bar (rendered next to `<DataGrid>`; it portals to
  the page) shows while rows are checked, and renders its children with their ids.
- **Notices.** Copy/paste/clear status shows as a sonner toast. A paste reports the cells it
  skipped (values a column can't take) and the cells that didn't fit (past the last row or
  column).

## Editing

One cell edits at a time, and it is always the lone focused cell: no range, no checked rows. The
session lives in the editing feature (`lib/data-grid-edit.ts` names its states, refusals and
keys), and every call returns an outcome instead of throwing:

- `cell.startEdit(seed?)` opens the editor, on the stored value or on a typed character. It
  clears checked rows and ranges first. A read-only cell refuses with `read-only`, a checkbox
  (it toggles in place) with `no-editor`, the open cell with `already-editing`.
- `cell.setDraft(value)` / `cell.resetDraft()` report what the editor would write. An editor
  closed without a change writes nothing, even if the value changed underneath.
- `cell.endEdit(end)` / `table.endEdit(end)` end it once: `commit` writes the draft (and may
  move), `pick` writes its value now, `cancel` writes nothing. A later end is refused with
  `not-editing`, and another cell's call with `other-cell`.
- `table.getEditSession()` / `cell.getEditSession()` read it.

Escape alone discards an edit. A focus move, a new range, a checked row, hiding the column or a
click elsewhere commits it; a deleted row or column cancels it. Multi-select saves each toggle as
it happens, so Escape keeps them.

## Keyboard

Arrows / Tab / Home / End / PageUp / PageDown move (Shift extends, Ctrl/Cmd jumps to the edge;
Alt+Up/Down pages like PageUp/PageDown, Alt+PageUp/PageDown pages sideways); Enter, F2 or typing
edits, Enter commits and moves down, Escape cancels an edit, else a pending cut, else clears the
selection;
Delete/Backspace clears; Ctrl/Cmd+C, X, V copy, cut, paste (TSV); Ctrl/Cmd+Z undoes (with
`onUndo`), Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes (with `onRedo`); Ctrl/Cmd+A selects all; Shift+F10
or the context-menu key opens the cell menu; Shift+Enter adds a row (with `onRowAdd`);
Ctrl/Cmd+Backspace deletes selected rows (with `onRowsDelete`); Ctrl/Cmd+Shift+F and
Ctrl/Cmd+Shift+S toggle the filter and sort menus.
From a focused header (ArrowUp from the first row), Left/Right/Home/End/Tab move between headers,
Shift+Left/Right reorders the column, Alt+Left/Right resizes it, ArrowDown returns to the body.

## Layout

- `src/lib/` — the grid's logic outside components: types (`data-grid-types`), value coercion
  and TSV (`data-grid-values`), the TanStack features (`data-grid-features`), the cell edit
  session's states, transitions and editor keys (`data-grid-edit`), column helpers
  (`data-grid-columns`), selection and layout helpers (`data-grid-layout`), DOM focus, scroll and
  measuring helpers (`data-grid-dom`), filter AST helpers (`filter-utils`), view ⇄ grid state
  mapping (`view-layout`) and select option colors (`select-option-colors`). Tested with
  `node:test` (`pnpm -F @repo/datagrid test`).
- `src/hooks/` — `useDataGrid` and the focus, keyboard and pointer controllers, plus small
  shared hooks (row counts, debounced callbacks, menu shortcuts, list keys, badge overflow).
- `src/components/data-grid/` — the grid, its cells (`cells/`), header menu, context menu,
  paste dialog, the select column, and the toolbar pieces (filter, sort, row height, view, row
  count, action bar).

Shared primitives (faceted, sortable, action bar, calendar, command, …) live in
`@repo/ui/components/*`.
