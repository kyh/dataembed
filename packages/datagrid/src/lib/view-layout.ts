import type { SortItem } from "@repo/contract/crm/filter-schema";
import type { ViewColumn } from "@repo/contract/crm/view-schema";
import type {
  ColumnOrderState,
  ColumnPinningState,
  ColumnSizingState,
  ColumnVisibilityState,
  SortingState,
} from "@tanstack/react-table";

import { SELECT_COLUMN_ID } from "./data-grid-columns";

/**
 * Converts between a saved view (`ViewConfig.columns` / `sorts`) and the grid's controlled
 * TanStack state, so a records page can hydrate the grid from a view and persist edits back.
 * Column ids are attribute ids.
 */

const MIN_VIEW_COLUMN_WIDTH = 40;
const MAX_VIEW_COLUMN_WIDTH = 1200;

/** The column-layout slices of grid state a saved view owns. */
export interface GridColumnLayout {
  columnOrder: ColumnOrderState;
  columnPinning: ColumnPinningState;
  columnSizing: ColumnSizingState;
  columnVisibility: ColumnVisibilityState;
}

interface GridColumnLayoutOptions {
  /** Utility columns pinned before every attribute column. Defaults to `["select"]`. */
  leadingColumnIds?: string[];
}

export const getGridColumnLayout = (
  columns: ViewColumn[],
  { leadingColumnIds = [SELECT_COLUMN_ID] }: GridColumnLayoutOptions = {},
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

/**
 * The view columns for the grid's current layout. `attributeIds` are the object's attribute
 * columns in their default order; utility columns are dropped.
 */
export const getViewColumns = (layout: GridColumnLayout, attributeIds: string[]): ViewColumn[] => {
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

export const getSortingState = (sorts: SortItem[]): SortingState =>
  sorts.map(({ attributeId, direction }) => ({ desc: direction === "desc", id: attributeId }));

export const getSortItems = (sorting: SortingState): SortItem[] =>
  sorting.map(({ desc, id }) => ({ attributeId: id, direction: desc ? "desc" : "asc" }));
