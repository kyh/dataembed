import { pluralize } from "@repo/contract/text";
import { assignTableAPIs, makeStateUpdater, setStateSlice } from "@tanstack/react-table";
import type { OnChangeFn, TableFeature } from "@tanstack/react-table";

import {
  getDataColumnIds,
  getDisplayColumns,
  getHasCustomCell,
  getIsDataColumn,
  getRowCellValue,
  getRowIndexById,
} from "../data-grid-columns.ts";
import { getCellKey } from "../data-grid-layout.ts";
import { getSelectionTargetCells } from "../data-grid-selection.ts";
import type {
  CellPosition,
  CellUpdate,
  CutCell,
  DataGridNotice,
  PasteChoice,
  PasteOutcome,
  PasteRefusal,
  PasteState,
  PendingCut,
} from "../data-grid-types.ts";
import {
  formatTsv,
  getEmptyCellValue,
  getIsSameCellValue,
  parsePastedCellValue,
  parseTsv,
  serializeCellValue,
  toJsonValue,
} from "../data-grid-values.ts";
import { notify, runRowAdd, updateCells } from "./data-feature.ts";
import type { RowAddRun } from "./data-feature.ts";
import { asDataGrid, getColumnVariant, getIsTableReadOnly } from "./data-grid-table.ts";
import type { DataGridColumn, DataGridTable } from "./data-grid-table.ts";

const ROWS_ADD_POLL_INTERVAL_MS = 100;

const ROWS_ADD_POLL_ATTEMPTS = 50;

export interface TableState_DataGridClipboard {
  paste: PasteState;
  pendingCut: PendingCut | null;
}

export interface TableOptions_DataGridClipboard {
  /** Read at each copy, cut and paste; defaults to `navigator.clipboard`. */
  clipboard?: Pick<Clipboard, "readText" | "writeText">;
  /** The most rows one paste adds; the paste dialog says what won't fit. No cap when omitted. */
  maxRowsAdd?: number;
  onPasteChange?: OnChangeFn<PasteState>;
  onPendingCutChange?: OnChangeFn<PendingCut | null>;
  /**
   * Adds up to `count` empty rows after the last loaded row when a paste needs more rows than are
   * loaded, holding the grid's one row add, and resolves with the ids it added: the paste fills
   * them once they load. It reports its own failure, like `onRowAdd`.
   */
  onRowsAdd?: (count: number) => Promise<readonly string[]>;
}

export interface Table_DataGridClipboard {
  /** Ends a pending cut; whether there was one. */
  cancelCut: () => boolean;
  /** Backs out of the paste dialog, whatever it is doing: rows it already added stay empty. */
  cancelPaste: () => void;
  /**
   * Clears the selected cells to each column's empty value (Delete, Backspace, the context menu's
   * Clear), then drops a range selection and a pending cut.
   */
  clearSelectedCells: () => void;
  /** Answers the paste dialog; refused unless it is asking, so rows are added once. */
  confirmPaste: (choice: PasteChoice) => Promise<PasteOutcome>;
  copySelectedCells: () => Promise<void>;
  cutSelectedCells: () => Promise<void>;
  /** The row's cut columns while a cut is pending; the same set for the life of the cut. */
  getCutColumnIds: (rowId: string) => ReadonlySet<string> | undefined;
  /** Pastes the clipboard from the focused cell, asking first when it needs rows. */
  pasteCells: () => Promise<PasteOutcome>;
}

const getEmptyValueForColumn = (table: DataGridTable, columnId: string) =>
  getEmptyCellValue(getColumnVariant(table, columnId));

const getClipboard = (table: DataGridTable) => table.options.clipboard ?? navigator.clipboard;

const endCut = (table: DataGridTable) => {
  if (!table.atoms.pendingCut.get()) {
    return false;
  }

  setStateSlice(table, "pendingCut", null);

  return true;
};

const serializeSelectedCells = (table: DataGridTable) => {
  const selected = getSelectionTargetCells(table);

  if (selected.length === 0) {
    return null;
  }

  const cellKeys = new Set(selected.map((cell) => getCellKey(cell.rowId, cell.columnId)));
  const rowIds = new Set(selected.map((cell) => cell.rowId));
  const selectedColumnIds = new Set(selected.map((cell) => cell.columnId));
  const rows = table.getRowModel().rows.filter((row) => rowIds.has(row.id));

  const columns = getDisplayColumns(table).filter(
    (column) => getIsDataColumn(column) && selectedColumnIds.has(column.id),
  );

  const lines = rows.map((row) =>
    columns.map((column) => {
      if (!cellKeys.has(getCellKey(row.id, column.id))) {
        return null;
      }

      const value = getRowCellValue(row, column.id);

      return {
        cell: { columnId: column.id, rowId: row.id, value: toJsonValue(value) },
        field: serializeCellValue(value, column.columnDef.meta?.cell?.variant),
      };
    }),
  );

  const cells = lines.map((line) => line.map((entry) => entry?.cell ?? null));

  const columnIdsByRow = new Map(
    cells.map(
      (line, index) =>
        [
          rows[index]?.id ?? "",
          new Set(line.flatMap((cell) => (cell ? [cell.columnId] : []))),
        ] satisfies [string, ReadonlySet<string>],
    ),
  );

  const text = formatTsv(lines.map((line) => line.map((entry) => entry?.field ?? "")));

  return { cellCount: selected.length, cut: { cells, columnIdsByRow, text } };
};

const writeSelectedCells = async (table: DataGridTable, isCut: boolean) => {
  if (isCut && getIsTableReadOnly(table)) {
    return;
  }

  const serialized = serializeSelectedCells(table);

  if (!serialized) {
    return;
  }

  const cells = pluralize(serialized.cellCount, "cell");

  try {
    await getClipboard(table).writeText(serialized.cut.text);

    if (isCut) {
      setStateSlice(table, "pendingCut", serialized.cut);
    } else {
      endCut(table);
    }

    notify(table, {
      message: isCut ? `${cells} cut: paste to move, Esc to cancel` : `${cells} copied`,
      variant: "success",
    });
  } catch (error) {
    notify(table, {
      message: error instanceof Error ? error.message : `Failed to ${isCut ? "cut" : "copy"} cells`,
      variant: "error",
    });
  }
};

const clearSelectedCells = (table: DataGridTable) => {
  const cells = getSelectionTargetCells(table);

  if (cells.length === 0 || getIsTableReadOnly(table)) {
    return;
  }

  const cleared = updateCells(
    table,
    cells.map(({ columnId, rowId }) => ({
      columnId,
      rowId,
      value: getEmptyValueForColumn(table, columnId),
    })),
  );

  table.select({ type: "clear" });
  endCut(table);

  if (cleared.length > 0) {
    notify(table, { message: `${pluralize(cleared.length, "cell")} cleared`, variant: "success" });
  }
};

const waitForRows = async (
  table: DataGridTable,
  rowIds: readonly string[],
  isCurrent: () => boolean,
) => {
  const getIsLoaded = () => {
    const { rowsById } = table.getCoreRowModel();

    return rowIds.every((rowId) => rowsById[rowId] !== undefined);
  };

  const pollFrom = async (attempt: number) => {
    if (attempt >= ROWS_ADD_POLL_ATTEMPTS || !isCurrent() || getIsLoaded()) {
      return;
    }

    // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form in browsers
    await new Promise((resolve) => {
      setTimeout(resolve, ROWS_ADD_POLL_INTERVAL_MS);
    });
    await pollFrom(attempt + 1);
  };

  await pollFrom(0);
};

type PasteTarget =
  | { columnIndex: number; kind: "block"; rowIndex: number; values: string[][] }
  | { cells: CellPosition[]; kind: "fill"; text: string };

const getPasteTarget = (
  table: DataGridTable,
  anchor: CellPosition,
  clipboardRows: string[][],
  dataColumnIds: string[],
) => {
  const block = {
    columnIndex: dataColumnIds.indexOf(anchor.columnId),
    kind: "block",
    rowIndex: getRowIndexById(table, anchor.rowId),
    values: clipboardRows,
  } satisfies PasteTarget;

  const singleValue = clipboardRows.length === 1 ? clipboardRows[0] : undefined;
  const text = singleValue?.length === 1 ? singleValue[0] : undefined;

  if (text === undefined) {
    return block;
  }

  const cells = getSelectionTargetCells(table).filter(
    ({ columnId, rowId }) =>
      getRowIndexById(table, rowId) !== -1 && dataColumnIds.includes(columnId),
  );

  return cells.length < 2 ? block : ({ cells, kind: "fill", text } satisfies PasteTarget);
};

interface PastePlan {
  clears: CellUpdate[];
  range: { anchor: CellPosition; focus: CellPosition } | null;
  skippedCount: number;
  unplacedCount: number;
  updates: CellUpdate[];
}

const countFields = (rows: readonly (readonly string[])[]) =>
  rows.reduce((count, row) => count + row.length, 0);

const getMovedSourceClears = (
  table: DataGridTable,
  sources: readonly CutCell[],
  updates: readonly CellUpdate[],
) => {
  const written = new Set(updates.map((update) => getCellKey(update.rowId, update.columnId)));
  const { rowsById } = table.getCoreRowModel();

  return sources.flatMap((source) => {
    const row = rowsById[source.rowId];

    const isUnchanged =
      row !== undefined &&
      getIsSameCellValue(
        getRowCellValue(row, source.columnId),
        source.value,
        getColumnVariant(table, source.columnId),
      );

    return isUnchanged && !written.has(getCellKey(source.rowId, source.columnId))
      ? [
          {
            columnId: source.columnId,
            rowId: source.rowId,
            value: getEmptyValueForColumn(table, source.columnId),
          },
        ]
      : [];
  });
};

const parsePasteFor = (column: DataGridColumn | undefined, text: string) =>
  column && column.getCanEdit() && !getHasCustomCell(column)
    ? parsePastedCellValue(text, column.columnDef.meta?.cell)
    : null;

const planFill = (
  table: DataGridTable,
  target: Extract<PasteTarget, { kind: "fill" }>,
  moving: PendingCut | null,
) => {
  const columnsById = table.getAllFlatColumnsById();
  const updates: CellUpdate[] = [];
  let skippedCount = 0;

  for (const { columnId, rowId } of target.cells) {
    const parsed = parsePasteFor(columnsById[columnId], target.text);

    if (parsed) {
      updates.push({ columnId, rowId, value: parsed.value });
    } else {
      skippedCount += 1;
    }
  }

  const source = updates.length > 0 ? moving?.cells[0]?.[0] : undefined;

  return {
    clears: getMovedSourceClears(table, source ? [source] : [], updates),
    range: null,
    skippedCount,
    unplacedCount: 0,
    updates,
  } satisfies PastePlan;
};

const cellAt = (rowId: string | undefined, columnId: string | undefined) =>
  rowId === undefined || columnId === undefined ? null : { columnId, rowId };

const planBlock = (
  table: DataGridTable,
  target: Extract<PasteTarget, { kind: "block" }>,
  dataColumnIds: string[],
  moving: PendingCut | null,
) => {
  const { rows } = table.getRowModel();
  const columnsById = table.getAllFlatColumnsById();
  const sources: CutCell[] = [];
  const updates: CellUpdate[] = [];
  let endColumnIndex = target.columnIndex;
  let endRowIndex = target.rowIndex;
  let skippedCount = 0;
  let unplacedCount = 0;

  for (const [pasteRowIndex, pasteRow] of target.values.entries()) {
    const rowIndex = target.rowIndex + pasteRowIndex;
    const rowId = rows[rowIndex]?.id;

    if (rowId === undefined) {
      unplacedCount += countFields(target.values.slice(pasteRowIndex));
      break;
    }

    for (const [pasteColumnIndex, text] of pasteRow.entries()) {
      const columnIndex = target.columnIndex + pasteColumnIndex;
      const columnId = dataColumnIds[columnIndex];

      if (columnId === undefined) {
        unplacedCount += pasteRow.length - pasteColumnIndex;
        break;
      }

      endRowIndex = Math.max(endRowIndex, rowIndex);
      endColumnIndex = Math.max(endColumnIndex, columnIndex);

      const parsed = parsePasteFor(columnsById[columnId], text);

      if (!parsed) {
        skippedCount += 1;
        continue;
      }

      updates.push({ columnId, rowId, value: parsed.value });

      const source = moving?.cells[pasteRowIndex]?.[pasteColumnIndex];

      if (source) {
        sources.push(source);
      }
    }
  }

  const anchor = cellAt(rows[target.rowIndex]?.id, dataColumnIds[target.columnIndex]);
  const focus = cellAt(rows[endRowIndex]?.id, dataColumnIds[endColumnIndex]);

  return {
    clears: getMovedSourceClears(table, sources, updates),
    range: anchor === null || focus === null ? null : { anchor, focus },
    skippedCount,
    unplacedCount,
    updates,
  } satisfies PastePlan;
};

const getAnchoredTarget = (table: DataGridTable, anchor: CellPosition, text: string) => {
  const target = getPasteTarget(table, anchor, parseTsv(text), getDataColumnIds(table));

  return target.kind === "block" && (target.rowIndex === -1 || target.columnIndex === -1)
    ? null
    : target;
};

const applyPaste = (table: DataGridTable, target: PasteTarget, text: string) => {
  const cut = table.atoms.pendingCut.get();
  const moving = cut?.text === text.replaceAll("\r\n", "\n") ? cut : null;

  const plan: PastePlan =
    target.kind === "fill"
      ? planFill(table, target, moving)
      : planBlock(table, target, getDataColumnIds(table), moving);

  endCut(table);

  const clearKeys = new Set(plan.clears.map((clear) => getCellKey(clear.rowId, clear.columnId)));

  const written =
    plan.updates.length > 0 ? updateCells(table, [...plan.updates, ...plan.clears]) : [];

  if (plan.updates.length > 0 && plan.range) {
    table.select({ ...plan.range, type: "range" });
  }

  return {
    kind: "applied",
    moved: moving !== null,
    pastedCount: written.filter(
      (update) => !clearKeys.has(getCellKey(update.rowId, update.columnId)),
    ).length,
    skippedCount: plan.skippedCount,
    unplacedCount: plan.unplacedCount,
  } satisfies Extract<PasteOutcome, { kind: "applied" }>;
};

type PasteEvent =
  | { kind: "add-rows"; run: symbol }
  | {
      anchor: CellPosition;
      kind: "ask";
      rowsNeeded: number;
      rowsToAdd: number;
      text: string;
    }
  | { kind: "cancel" }
  | { kind: "keep-rows" }
  | { kind: "settle"; run: symbol }
  | { kind: "start" };

type PasteStep = { kind: "ok"; next: PasteState } | { kind: "refused"; reason: PasteRefusal };

const IDLE_PASTE: PasteState = { status: "idle" };

const okStep = (next: PasteState) => ({ kind: "ok", next }) satisfies PasteStep;

const refusedStep = (reason: PasteRefusal) => ({ kind: "refused", reason }) satisfies PasteStep;

const stepPaste = (state: PasteState, event: PasteEvent) => {
  switch (event.kind) {
    case "start": {
      return state.status === "idle" ? okStep(state) : refusedStep("busy");
    }

    case "ask": {
      const { anchor, rowsNeeded, rowsToAdd, text } = event;

      return state.status === "idle"
        ? okStep({ anchor, rowsNeeded, rowsToAdd, status: "confirming", text })
        : refusedStep("busy");
    }

    case "add-rows":
    case "keep-rows": {
      if (state.status !== "confirming") {
        return refusedStep(state.status === "idle" ? "nothing-waiting" : "busy");
      }

      return okStep(
        event.kind === "add-rows"
          ? { ...state, run: event.run, status: "adding-rows" }
          : IDLE_PASTE,
      );
    }

    case "cancel": {
      return okStep(IDLE_PASTE);
    }

    case "settle": {
      return state.status === "adding-rows" && state.run === event.run
        ? okStep(IDLE_PASTE)
        : refusedStep("nothing-waiting");
    }

    default: {
      return event satisfies never;
    }
  }
};

const runPasteStep = (table: DataGridTable, event: PasteEvent) => {
  const state = table.atoms.paste.get();
  const step = stepPaste(state, event);

  if (step.kind === "ok" && step.next !== state) {
    setStateSlice(table, "paste", step.next);
  }

  return step;
};

const getPasteNotice = (outcome: PasteOutcome) => {
  switch (outcome.kind) {
    case "applied": {
      const { moved, pastedCount, skippedCount, unplacedCount } = outcome;

      const extra = [
        skippedCount > 0 && pastedCount > 0 ? `${skippedCount} skipped` : null,
        unplacedCount > 0 ? `${unplacedCount} didn't fit` : null,
      ].filter((part) => part !== null);

      if (pastedCount > 0) {
        const done = `${pluralize(pastedCount, "cell")} ${moved ? "moved" : "pasted"}`;

        return {
          message: [done, ...extra].join(", "),
          variant: "success",
        } satisfies DataGridNotice | null;
      }

      if (skippedCount === 0) {
        return null;
      }

      const skipped = `${pluralize(skippedCount, "cell")} skipped: values don't fit the columns`;

      return {
        message: [skipped, ...extra].join(", "),
        variant: "error",
      } satisfies DataGridNotice | null;
    }

    case "confirming": {
      return null;
    }

    case "cancelled": {
      return (
        outcome.addedRowCount > 0
          ? {
              message: `Paste cancelled; ${pluralize(outcome.addedRowCount, "new row")} left empty`,
              variant: "error",
            }
          : null
      ) satisfies DataGridNotice | null;
    }

    case "refused": {
      return (
        outcome.reason === "empty-clipboard"
          ? { message: "The clipboard has no text to paste", variant: "error" }
          : null
      ) satisfies DataGridNotice | null;
    }

    case "failed": {
      return (
        outcome.step === "add-rows" ? null : { message: outcome.message, variant: "error" }
      ) satisfies DataGridNotice | null;
    }

    default: {
      return outcome satisfies never;
    }
  }
};

const finishPaste = (table: DataGridTable, outcome: PasteOutcome) => {
  const notice = getPasteNotice(outcome);

  if (notice) {
    notify(table, notice);
  }

  return outcome;
};

const getPasteAnchor = (table: DataGridTable) => {
  const { focus } = table.getSelection();

  return focus &&
    !getIsTableReadOnly(table) &&
    getIsDataColumn(table.getAllFlatColumnsById()[focus.columnId])
    ? focus
    : null;
};

const pasteCells = async (table: DataGridTable) => {
  const anchor = getPasteAnchor(table);

  if (!anchor) {
    return finishPaste(table, { kind: "refused", reason: "no-target" });
  }

  const started = runPasteStep(table, { kind: "start" });

  if (started.kind === "refused") {
    return finishPaste(table, started);
  }

  let text: string;

  try {
    text = await getClipboard(table).readText();
  } catch (error) {
    return finishPaste(table, {
      kind: "failed",
      message: error instanceof Error ? error.message : "Couldn't read the clipboard",
      step: "read-clipboard",
    });
  }

  if (!text) {
    return finishPaste(table, { kind: "refused", reason: "empty-clipboard" });
  }

  const resumed = runPasteStep(table, { kind: "start" });

  if (resumed.kind === "refused") {
    return finishPaste(table, resumed);
  }

  const target = getAnchoredTarget(table, anchor, text);

  if (!target) {
    return finishPaste(table, { kind: "refused", reason: "no-target" });
  }

  const { maxRowsAdd, onRowsAdd } = table.options;

  const rowsNeeded =
    target.kind === "block"
      ? target.rowIndex + target.values.length - table.getRowModel().rows.length
      : 0;

  const rowsToAdd = Math.min(rowsNeeded, maxRowsAdd ?? rowsNeeded);

  if (rowsToAdd > 0 && onRowsAdd) {
    const asked = runPasteStep(table, { anchor, kind: "ask", rowsNeeded, rowsToAdd, text });

    return finishPaste(
      table,
      asked.kind === "refused" ? asked : { kind: "confirming", rowsNeeded, rowsToAdd },
    );
  }

  return finishPaste(table, applyPaste(table, target, text));
};

const pasteAt = (table: DataGridTable, anchor: CellPosition, text: string) => {
  const target = getAnchoredTarget(table, anchor, text);

  return (
    target
      ? applyPaste(table, target, text)
      : { kind: "failed", message: "The row this paste started from is gone", step: "find-anchor" }
  ) satisfies PasteOutcome;
};

const getIsCurrentRun = (table: DataGridTable, run: symbol) => {
  const paste = table.atoms.paste.get();

  return paste.status === "adding-rows" && paste.run === run;
};

const addRowsAndPaste = async (
  table: DataGridTable,
  onRowsAdd: (count: number) => Promise<readonly string[]>,
  { anchor, rowsToAdd, text }: Extract<PasteState, { status: "confirming" }>,
  run: symbol,
) => {
  const isCurrent = () => getIsCurrentRun(table, run);
  let added: RowAddRun<readonly string[]>;

  try {
    added = await runRowAdd(table, rowsToAdd, async () => {
      const rowIds = await onRowsAdd(rowsToAdd);
      await waitForRows(table, rowIds, isCurrent);

      return rowIds;
    });
  } catch (error) {
    if (!isCurrent()) {
      return finishPaste(table, { addedRowCount: 0, kind: "cancelled" });
    }

    runPasteStep(table, { kind: "settle", run });

    return finishPaste(table, {
      kind: "failed",
      message: error instanceof Error ? error.message : "Couldn't add rows",
      step: "add-rows",
    });
  }

  if (!isCurrent()) {
    const addedRowCount = added.kind === "done" ? added.value.length : 0;

    return finishPaste(table, { addedRowCount, kind: "cancelled" });
  }

  runPasteStep(table, { kind: "settle", run });

  return finishPaste(
    table,
    added.kind === "done" ? pasteAt(table, anchor, text) : { kind: "refused", reason: "busy" },
  );
};

const confirmPaste = async (table: DataGridTable, choice: PasteChoice) => {
  const asked = table.atoms.paste.get();
  const onRowsAdd = choice === "add-rows" ? table.options.onRowsAdd : undefined;

  if (onRowsAdd && asked.status === "confirming" && table.atoms.rowAdd.get().kind === "adding") {
    return finishPaste(table, { kind: "refused", reason: "busy" });
  }

  const run = Symbol("paste");
  const step = runPasteStep(table, onRowsAdd ? { kind: "add-rows", run } : { kind: "keep-rows" });

  if (step.kind === "refused" || asked.status !== "confirming") {
    return finishPaste(table, {
      kind: "refused",
      reason: step.kind === "refused" ? step.reason : "nothing-waiting",
    });
  }

  return onRowsAdd
    ? await addRowsAndPaste(table, onRowsAdd, asked, run)
    : finishPaste(table, pasteAt(table, asked.anchor, asked.text));
};

export const dataGridClipboardFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridClipboardFeature", table, {
      table_cancelCut: { fn: () => endCut(instance) },
      table_cancelPaste: {
        fn: () => {
          runPasteStep(instance, { kind: "cancel" });
        },
      },
      table_clearSelectedCells: {
        fn: () => {
          clearSelectedCells(instance);
        },
      },
      table_confirmPaste: {
        fn: async (choice: PasteChoice) => await confirmPaste(instance, choice),
      },
      table_copySelectedCells: {
        fn: async () => {
          await writeSelectedCells(instance, false);
        },
      },
      table_cutSelectedCells: {
        fn: async () => {
          await writeSelectedCells(instance, true);
        },
      },
      table_getCutColumnIds: {
        fn: (rowId: string) => instance.atoms.pendingCut.get()?.columnIdsByRow.get(rowId),
      },
      table_pasteCells: { fn: async () => await pasteCells(instance) },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridClipboard = {
      onPasteChange: makeStateUpdater("paste", table),
      onPendingCutChange: makeStateUpdater("pendingCut", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({
    paste: IDLE_PASTE,
    pendingCut: null,
    ...initialState,
  }),
};
