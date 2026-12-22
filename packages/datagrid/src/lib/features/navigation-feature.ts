import { assignTableAPIs } from "@tanstack/react-table";
import type { TableFeature } from "@tanstack/react-table";

import { getDataColumnIds, getDisplayColumns, getRowIndexById } from "../data-grid-columns.ts";
import { getSelectionEdgePosition, getTabTargetCell } from "../data-grid-layout.ts";
import type { CellPosition, NavigationDirection } from "../data-grid-types.ts";
import { asDataGrid } from "./data-grid-table.ts";
import type { DataGridTable } from "./data-grid-table.ts";

const DEFAULT_PAGE_SIZE = 10;

const HORIZONTAL_PAGE_SIZE = 5;

interface NavigateOptions {
  extend?: boolean;
  pageSize?: number;
}

export interface TableOptions_DataGridNavigation {
  onCellFocus?: (cell: CellPosition) => void;
}

export interface Table_DataGridNavigation {
  getNavigationTarget: (
    from: CellPosition,
    direction: NavigationDirection,
    options?: NavigateOptions,
  ) => CellPosition | null;
  navigate: (direction: NavigationDirection, options?: NavigateOptions) => CellPosition | null;
}

const getSteppedColumnId = (ids: string[], from: CellPosition, step: number) => {
  const columnIndex = ids.indexOf(from.columnId);

  if (columnIndex === -1) {
    return from.columnId;
  }

  const nextIndex = Math.min(ids.length - 1, Math.max(0, columnIndex + step));

  return ids[nextIndex] ?? from.columnId;
};

const getNavigationIndexes = (
  table: DataGridTable,
  from: CellPosition,
  rowIndex: number,
  direction: NavigationDirection,
  options: NavigateOptions,
) => {
  const rowCount = table.getRowModel().rows.length;
  const lastRowIndex = rowCount - 1;
  const columnIds = getDisplayColumns(table).map((column) => column.id);
  const dataColumnIds = getDataColumnIds(table);
  const firstDataColumnId = dataColumnIds[0] ?? from.columnId;
  const lastDataColumnId = dataColumnIds.at(-1) ?? from.columnId;
  const stay = { columnId: from.columnId, rowIndex };

  switch (direction) {
    case "left":
    case "right": {
      const ids = options.extend === true ? dataColumnIds : columnIds;

      return { ...stay, columnId: getSteppedColumnId(ids, from, direction === "right" ? 1 : -1) };
    }

    case "home": {
      return { ...stay, columnId: firstDataColumnId };
    }

    case "end": {
      return { ...stay, columnId: lastDataColumnId };
    }

    case "ctrl+home": {
      return { columnId: firstDataColumnId, rowIndex: 0 };
    }

    case "ctrl+end": {
      return { columnId: lastDataColumnId, rowIndex: lastRowIndex };
    }

    case "pageleft":
    case "pageright": {
      const step = direction === "pageright" ? HORIZONTAL_PAGE_SIZE : -HORIZONTAL_PAGE_SIZE;

      return { ...stay, columnId: getSteppedColumnId(dataColumnIds, from, step) };
    }

    case "tab":
    case "shift+tab": {
      const tabbable = new Set(dataColumnIds);

      return getTabTargetCell({
        columnId: from.columnId,
        columnIds,
        getIsColumnTabbable: (columnId) => tabbable.has(columnId),
        isBackward: direction === "shift+tab",
        rowCount,
        rowIndex,
      });
    }

    default: {
      const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;

      const steps: Record<typeof direction, number> = {
        "ctrl+down": lastRowIndex,
        "ctrl+up": -rowIndex,
        down: 1,
        pagedown: pageSize,
        pageup: -pageSize,
        up: -1,
      };

      return {
        ...stay,
        rowIndex: Math.min(lastRowIndex, Math.max(0, rowIndex + steps[direction])),
      };
    }
  }
};

const getNavigationTarget = (
  table: DataGridTable,
  from: CellPosition,
  direction: NavigationDirection,
  options: NavigateOptions = {},
) => {
  const rowIndex = getRowIndexById(table, from.rowId);

  if (rowIndex === -1) {
    return null;
  }

  const target = getNavigationIndexes(table, from, rowIndex, direction, options);
  const nextRow = target ? table.getRowModel().rows[target.rowIndex] : undefined;

  if (!target || !nextRow || (nextRow.id === from.rowId && target.columnId === from.columnId)) {
    return null;
  }

  return { columnId: target.columnId, rowId: nextRow.id };
};

const navigate = (
  table: DataGridTable,
  direction: NavigationDirection,
  options: NavigateOptions = {},
) => {
  const selection = table.getSelection();

  if (!selection.focus) {
    return null;
  }

  if (options.extend !== true) {
    const target = getNavigationTarget(table, selection.focus, direction, options);
    table.select(target ? { anchor: target, type: "range" } : { type: "clear" });

    return target;
  }

  const from =
    selection.kind === "cells" ? getSelectionEdgePosition(selection.ranges) : selection.focus;

  const target = from && getNavigationTarget(table, from, direction, options);

  if (target) {
    table.select({ to: target, type: "extend" });
  }

  return target;
};

export const dataGridNavigationFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);

    assignTableAPIs("dataGridNavigationFeature", table, {
      table_getNavigationTarget: {
        fn: (from: CellPosition, direction: NavigationDirection, options?: NavigateOptions) =>
          getNavigationTarget(instance, from, direction, options),
      },
      table_navigate: {
        fn: (direction: NavigationDirection, options?: NavigateOptions) =>
          navigate(instance, direction, options),
      },
    });
  },
};
