import type { CellSelectionBounds, CellSelectionState } from "@tanstack/react-table";

import type { CellPosition, ColumnWindow, RowHeightValue } from "./data-grid-types";

/** Pure layout and selection helpers shared by the grid's features and components. */

const CELL_KEY_SEPARATOR = "\u001F";

const ROW_HEIGHTS: Record<RowHeightValue, number> = {
  "extra-tall": 96,
  medium: 56,
  short: 36,
  tall: 76,
};

const LINE_COUNTS: Record<RowHeightValue, number> = {
  "extra-tall": 4,
  medium: 2,
  short: 1,
  tall: 3,
};

export const getRowHeightValue = (rowHeight: RowHeightValue): number => ROW_HEIGHTS[rowHeight];

export const getLineCount = (rowHeight: RowHeightValue): number => LINE_COUNTS[rowHeight];

export const getCellKey = (rowId: string, columnId: string): string =>
  `${rowId}${CELL_KEY_SEPARATOR}${columnId}`;

export const parseCellKey = (cellKey: string): CellPosition => {
  const separatorIndex = cellKey.indexOf(CELL_KEY_SEPARATOR);
  if (separatorIndex === -1) {
    return { columnId: "", rowId: "" };
  }
  return {
    columnId: cellKey.slice(separatorIndex + CELL_KEY_SEPARATOR.length),
    rowId: cellKey.slice(0, separatorIndex),
  };
};

/** A string that changes only when the row's selected column spans change (memo key). */
export const getRowCellSelectionKey = (bounds: CellSelectionBounds[], rowIndex: number): string => {
  let key = "";
  for (const bound of bounds) {
    if (rowIndex >= bound.minRowIndex && rowIndex <= bound.maxRowIndex) {
      key += `${bound.minColumnIndex}:${bound.maxColumnIndex},`;
    }
  }
  return key;
};

/** The focused cell is the anchor of the most recent selection range. */
export const getFocusedCellPosition = (ranges: CellSelectionState): CellPosition | null => {
  const range = ranges.at(-1);
  return range ? { columnId: range.anchorColumnId, rowId: range.anchorRowId } : null;
};

/** The moving end of the most recent selection range. */
export const getSelectionEdgePosition = (ranges: CellSelectionState): CellPosition | null => {
  const range = ranges.at(-1);
  return range ? { columnId: range.focusColumnId, rowId: range.focusRowId } : null;
};

/** Whether more than the single focused cell is selected. */
export const getHasCellRangeSelection = (ranges: CellSelectionState): boolean => {
  const range = ranges.at(-1);
  if (!range) {
    return false;
  }
  return (
    ranges.length > 1 ||
    range.anchorRowId !== range.focusRowId ||
    range.anchorColumnId !== range.focusColumnId
  );
};

export const swapItems = <TItem>(items: TItem[], first: TItem, second: TItem): TItem[] =>
  items.map((item) => {
    if (item === first) {
      return second;
    }
    return item === second ? first : item;
  });

interface TabTargetParams {
  columnId: string;
  columnIds: string[];
  getIsColumnTabbable: (columnId: string) => boolean;
  isBackward: boolean;
  rowCount: number;
  rowIndex: number;
}

/** Where Tab / Shift+Tab moves to: the next tabbable column, wrapping to the next row. */
export const getTabTargetCell = ({
  columnId,
  columnIds,
  getIsColumnTabbable,
  isBackward,
  rowCount,
  rowIndex,
}: TabTargetParams): { columnId: string; rowIndex: number } | null => {
  const columnIndex = columnIds.indexOf(columnId);
  if (columnIndex === -1 || !columnIds.some(getIsColumnTabbable)) {
    return null;
  }

  const step = isBackward ? -1 : 1;
  let nextRowIndex = rowIndex;
  let nextColumnIndex = columnIndex;

  for (;;) {
    nextColumnIndex += step;
    if (nextColumnIndex >= columnIds.length) {
      nextColumnIndex = 0;
      nextRowIndex += 1;
    } else if (nextColumnIndex < 0) {
      nextColumnIndex = columnIds.length - 1;
      nextRowIndex -= 1;
    }
    if (nextRowIndex < 0 || nextRowIndex >= rowCount) {
      return null;
    }
    const nextColumnId = columnIds[nextColumnIndex];
    if (nextColumnId !== undefined && getIsColumnTabbable(nextColumnId)) {
      return { columnId: nextColumnId, rowIndex: nextRowIndex };
    }
  }
};

export type WindowedColumnEntry<TItem> =
  | { colIndex: number; item: TItem; type: "column" }
  | { key: string; size: number; type: "spacer" };

/**
 * Lays out a header/row's cells for column virtualization: start-pinned columns, the visible
 * window of center columns with spacers standing in for the rest, then end-pinned columns.
 */
export const getWindowedColumns = <TItem>(
  items: TItem[],
  columnWindow: ColumnWindow | null,
): WindowedColumnEntry<TItem>[] => {
  if (!columnWindow) {
    return items.map((item, colIndex) => ({ colIndex, item, type: "column" }));
  }

  const { startCount, centerCount, centerStart, centerEnd } = columnWindow;
  const entries: WindowedColumnEntry<TItem>[] = [];

  for (let colIndex = 0; colIndex < startCount; colIndex += 1) {
    const item = items[colIndex];
    if (item !== undefined) {
      entries.push({ colIndex, item, type: "column" });
    }
  }

  let offset = centerStart;
  let spacerCount = 0;
  for (const windowItem of columnWindow.items) {
    const colIndex = startCount + windowItem.index;
    const item = items[colIndex];
    if (item === undefined) {
      continue;
    }
    if (windowItem.start > offset) {
      spacerCount += 1;
      entries.push({
        key: `spacer-${spacerCount}`,
        size: windowItem.start - offset,
        type: "spacer",
      });
    }
    entries.push({ colIndex, item, type: "column" });
    offset = windowItem.end;
  }
  if (centerEnd > offset) {
    entries.push({ key: "spacer-end", size: centerEnd - offset, type: "spacer" });
  }

  for (let colIndex = startCount + centerCount; colIndex < items.length; colIndex += 1) {
    const item = items[colIndex];
    if (item !== undefined) {
      entries.push({ colIndex, item, type: "column" });
    }
  }

  return entries;
};

/** Serializes the column virtualizer's window so rows re-render only when it really changes. */
export const getColumnWindowKey = ({
  centerCount,
  centerEnd,
  centerStart,
  items,
  startCount,
}: ColumnWindow): string => {
  let key = `${startCount}|${centerCount}|${centerStart}|${centerEnd}|`;
  for (const item of items) {
    key += `${item.index}:${item.start}:${item.end},`;
  }
  return key;
};

export const parseColumnWindowKey = (key: string): ColumnWindow | null => {
  if (!key) {
    return null;
  }
  const [startCount, centerCount, centerStart, centerEnd, items = ""] = key.split("|");
  return {
    centerCount: Number(centerCount),
    centerEnd: Number(centerEnd),
    centerStart: Number(centerStart),
    items: items
      .split(",")
      .filter(Boolean)
      .map((item) => {
        const [index = 0, start = 0, end = 0] = item.split(":").map(Number);
        return { end, index, start };
      }),
    startCount: Number(startCount),
  };
};
