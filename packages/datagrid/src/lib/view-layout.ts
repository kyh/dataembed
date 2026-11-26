import type { SortItem } from "@repo/contract/filter/filter-schema";
import { MAX_VIEW_COLUMN_WIDTH, MIN_VIEW_COLUMN_WIDTH } from "@repo/contract/view/view-schema";
import type { RowHeight, ViewColumn, ViewCommonConfig } from "@repo/contract/view/view-schema";
import { functionalUpdate } from "@tanstack/react-table";
import type {
  ColumnOrderState,
  ColumnPinningState,
  ColumnSizingState,
  ColumnVisibilityState,
  OnChangeFn,
  SortingState,
  Updater,
} from "@tanstack/react-table";

/** A saved view's share of the grid: column order, pins, widths and visibility, sorts, row height. */
export type GridView = Pick<ViewCommonConfig, "columns" | "rowHeight" | "sorts">;

/** The columns a view lays out, from the grid's column defs in definition order. */
export interface ViewColumnIds {
  /** The data columns: a view lists these by id. */
  fieldIds: readonly string[];
  /** The utility columns before the first data column (select, open): they stay first, pinned. */
  leadingColumnIds: readonly string[];
}

interface GridColumnLayout {
  columnOrder: ColumnOrderState;
  columnPinning: ColumnPinningState;
  columnSizing: ColumnSizingState;
  columnVisibility: ColumnVisibilityState;
}

/** The grid's changes to the state a view controls. */
export interface ViewHandlers {
  onColumnOrderChange: OnChangeFn<ColumnOrderState>;
  onColumnPinningChange: OnChangeFn<ColumnPinningState>;
  onColumnSizingChange: OnChangeFn<ColumnSizingState>;
  onColumnVisibilityChange: OnChangeFn<ColumnVisibilityState>;
  onRowHeightChange: OnChangeFn<RowHeight>;
  onSortingChange: OnChangeFn<SortingState>;
}

const getGridColumnLayout = (columns: ViewColumn[], leadingColumnIds: readonly string[]) => {
  const columnVisibility: ColumnVisibilityState = {};
  const columnSizing: ColumnSizingState = {};

  for (const column of columns) {
    if (column.hidden) {
      columnVisibility[column.field] = false;
    }

    if (column.width !== undefined) {
      columnSizing[column.field] = column.width;
    }
  }

  return {
    columnOrder: [...leadingColumnIds, ...columns.map((column) => column.field)],
    columnPinning: {
      end: columns.flatMap((column) => (column.pinned === "right" ? [column.field] : [])),
      start: [
        ...leadingColumnIds,
        ...columns.flatMap((column) => (column.pinned === "left" ? [column.field] : [])),
      ],
    },
    columnSizing,
    columnVisibility,
  };
};

const toViewColumnWidth = (size: number | undefined) =>
  size === undefined
    ? undefined
    : Math.min(MAX_VIEW_COLUMN_WIDTH, Math.max(MIN_VIEW_COLUMN_WIDTH, Math.round(size)));

const getPinnedSide = (pinning: ColumnPinningState, fieldId: string) => {
  if (pinning.start.includes(fieldId)) {
    return "left" satisfies ViewColumn["pinned"];
  }

  return (pinning.end.includes(fieldId) ? "right" : undefined) satisfies ViewColumn["pinned"];
};

const getViewColumns = (layout: GridColumnLayout, fieldIds: readonly string[]) => {
  const known = new Set(fieldIds);
  const ordered = layout.columnOrder.filter((id) => known.has(id));
  const orderedSet = new Set(ordered);
  const ids = [...ordered, ...fieldIds.filter((id) => !orderedSet.has(id))];

  return ids.map((fieldId) => {
    const column: ViewColumn = {
      field: fieldId,
      hidden: layout.columnVisibility[fieldId] === false,
    };

    const pinned = getPinnedSide(layout.columnPinning, fieldId);

    if (pinned) {
      column.pinned = pinned;
    }

    const width = toViewColumnWidth(layout.columnSizing[fieldId]);

    if (width !== undefined) {
      column.width = width;
    }

    return column;
  });
};

const getSortingState = (sorts: SortItem[]) =>
  sorts.map(({ field: fieldId, direction }) => ({ desc: direction === "desc", id: fieldId }));

const getSortItems = (sorting: SortingState) =>
  sorting.map(({ desc, id }) => ({
    field: id,
    direction: desc ? "desc" : "asc",
  })) satisfies SortItem[];

/** `view` as grid state. */
export const getViewState = (view: GridView, { leadingColumnIds }: ViewColumnIds) => ({
  ...getGridColumnLayout(view.columns, leadingColumnIds),
  rowHeight: view.rowHeight,
  sorting: getSortingState(view.sorts),
});

/**
 * The grid's changes to the state a view controls, as `onViewChange` updates. A column change
 * rewrites the view's columns (every field, widths clamped to what the schema keeps); a sort
 * or row-height change touches only its own part.
 */
export const getViewHandlers = (
  onViewChange: OnChangeFn<GridView>,
  { fieldIds, leadingColumnIds }: ViewColumnIds,
) => {
  const onLayoutChange =
    <K extends keyof GridColumnLayout>(key: K) =>
    (updater: Updater<GridColumnLayout[K]>) => {
      onViewChange((previous) => {
        const layout = getGridColumnLayout(previous.columns, leadingColumnIds);
        const next = { ...layout, [key]: functionalUpdate(updater, layout[key]) };

        return { ...previous, columns: getViewColumns(next, fieldIds) };
      });
    };

  return {
    onColumnOrderChange: onLayoutChange("columnOrder"),
    onColumnPinningChange: onLayoutChange("columnPinning"),
    onColumnSizingChange: onLayoutChange("columnSizing"),
    onColumnVisibilityChange: onLayoutChange("columnVisibility"),
    onRowHeightChange: (updater) => {
      onViewChange((previous) => ({
        ...previous,
        rowHeight: functionalUpdate(updater, previous.rowHeight),
      }));
    },
    onSortingChange: (updater) => {
      onViewChange((previous) => ({
        ...previous,
        sorts: getSortItems(functionalUpdate(updater, getSortingState(previous.sorts))),
      }));
    },
  } satisfies ViewHandlers;
};
