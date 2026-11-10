import type { SortItem } from "@repo/contract/crm/filter-schema";
import { MAX_VIEW_COLUMN_WIDTH, MIN_VIEW_COLUMN_WIDTH } from "@repo/contract/crm/view-schema";
import type { RowHeight, ViewColumn, ViewSharedConfig } from "@repo/contract/crm/view-schema";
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
export type GridView = Pick<ViewSharedConfig, "columns" | "rowHeight" | "sorts">;

/** The columns a view lays out, from the grid's column defs in definition order. */
export interface ViewColumnIds {
  /** The data columns: a view lists these by id. */
  attributeIds: readonly string[];
  /** The utility columns before the first data column (select, open): they stay first, pinned. */
  leadingColumnIds: readonly string[];
}

/** The column-layout slices of grid state a saved view owns. */
interface GridColumnLayout {
  columnOrder: ColumnOrderState;
  columnPinning: ColumnPinningState;
  columnSizing: ColumnSizingState;
  columnVisibility: ColumnVisibilityState;
}

/** The grid state a view controls. */
export type ViewState = GridColumnLayout & { rowHeight: RowHeight; sorting: SortingState };

/** The grid's changes to `ViewState`. */
export interface ViewHandlers {
  onColumnOrderChange: OnChangeFn<ColumnOrderState>;
  onColumnPinningChange: OnChangeFn<ColumnPinningState>;
  onColumnSizingChange: OnChangeFn<ColumnSizingState>;
  onColumnVisibilityChange: OnChangeFn<ColumnVisibilityState>;
  onRowHeightChange: OnChangeFn<RowHeight>;
  onSortingChange: OnChangeFn<SortingState>;
}

const getGridColumnLayout = (
  columns: ViewColumn[],
  leadingColumnIds: readonly string[],
): GridColumnLayout => {
  const columnVisibility: ColumnVisibilityState = {};
  const columnSizing: ColumnSizingState = {};
  for (const column of columns) {
    if (column.hidden) {
      columnVisibility[column.attributeId] = false;
    }
    if (column.width !== undefined) {
      columnSizing[column.attributeId] = column.width;
    }
  }

  return {
    // Columns the view doesn't list (new attributes, utility columns after the attributes)
    // follow in definition order.
    columnOrder: [...leadingColumnIds, ...columns.map((column) => column.attributeId)],
    columnPinning: {
      end: columns
        .filter((column) => column.pinned === "right")
        .map((column) => column.attributeId),
      start: [
        ...leadingColumnIds,
        ...columns.filter((column) => column.pinned === "left").map((column) => column.attributeId),
      ],
    },
    columnSizing,
    columnVisibility,
  };
};

const toViewColumnWidth = (size: number | undefined): number | undefined =>
  size === undefined
    ? undefined
    : Math.min(MAX_VIEW_COLUMN_WIDTH, Math.max(MIN_VIEW_COLUMN_WIDTH, Math.round(size)));

const getPinnedSide = (pinning: ColumnPinningState, attributeId: string): ViewColumn["pinned"] => {
  if (pinning.start.includes(attributeId)) {
    return "left";
  }
  return pinning.end.includes(attributeId) ? "right" : undefined;
};

/** The view columns for a layout: every attribute column, in order; utility columns dropped. */
const getViewColumns = (
  layout: GridColumnLayout,
  attributeIds: readonly string[],
): ViewColumn[] => {
  const known = new Set(attributeIds);
  const ordered = layout.columnOrder.filter((id) => known.has(id));
  const orderedSet = new Set(ordered);
  const ids = [...ordered, ...attributeIds.filter((id) => !orderedSet.has(id))];

  return ids.map((attributeId) => {
    const column: ViewColumn = {
      attributeId,
      hidden: layout.columnVisibility[attributeId] === false,
    };
    const pinned = getPinnedSide(layout.columnPinning, attributeId);
    if (pinned) {
      column.pinned = pinned;
    }
    const width = toViewColumnWidth(layout.columnSizing[attributeId]);
    if (width !== undefined) {
      column.width = width;
    }
    return column;
  });
};

const getSortingState = (sorts: SortItem[]): SortingState =>
  sorts.map(({ attributeId, direction }) => ({ desc: direction === "desc", id: attributeId }));

const getSortItems = (sorting: SortingState): SortItem[] =>
  sorting.map(({ desc, id }) => ({ attributeId: id, direction: desc ? "desc" : "asc" }));

/** `view` as grid state. */
export const getViewState = (view: GridView, { leadingColumnIds }: ViewColumnIds): ViewState => ({
  ...getGridColumnLayout(view.columns, leadingColumnIds),
  rowHeight: view.rowHeight,
  sorting: getSortingState(view.sorts),
});

/**
 * The grid's changes to the state a view controls, as `onViewChange` updates. A column change
 * rewrites the view's columns (every attribute, widths clamped to what the schema keeps); a sort
 * or row-height change touches only its own part.
 */
export const getViewHandlers = (
  onViewChange: OnChangeFn<GridView>,
  { attributeIds, leadingColumnIds }: ViewColumnIds,
): ViewHandlers => {
  const onLayoutChange =
    <K extends keyof GridColumnLayout>(key: K): OnChangeFn<GridColumnLayout[K]> =>
    (updater: Updater<GridColumnLayout[K]>) =>
      onViewChange((previous) => {
        const layout = getGridColumnLayout(previous.columns, leadingColumnIds);
        const next = { ...layout, [key]: functionalUpdate(updater, layout[key]) };
        return { ...previous, columns: getViewColumns(next, attributeIds) };
      });

  return {
    onColumnOrderChange: onLayoutChange("columnOrder"),
    onColumnPinningChange: onLayoutChange("columnPinning"),
    onColumnSizingChange: onLayoutChange("columnSizing"),
    onColumnVisibilityChange: onLayoutChange("columnVisibility"),
    onRowHeightChange: (updater) =>
      onViewChange((previous) => ({
        ...previous,
        rowHeight: functionalUpdate(updater, previous.rowHeight),
      })),
    onSortingChange: (updater) =>
      onViewChange((previous) => ({
        ...previous,
        sorts: getSortItems(functionalUpdate(updater, getSortingState(previous.sorts))),
      })),
  };
};
