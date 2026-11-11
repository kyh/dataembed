import type { RowHeight } from "@repo/contract/crm/view-schema";
import type { CellSelectionBounds, CellSelectionRange } from "@tanstack/react-table";

import type { CellPosition, ColumnWindow } from "./data-grid-types";

const CELL_KEY_SEPARATOR = "\u001F";

/** Each row height preset's label, pixel size and how many text lines its cells show. */
export const ROW_HEIGHTS: Record<RowHeight, { label: string; lineCount: number; size: number }> = {
  "extra-tall": { label: "Extra tall", lineCount: 4, size: 96 },
  medium: { label: "Medium", lineCount: 2, size: 56 },
  short: { label: "Short", lineCount: 1, size: 36 },
  tall: { label: "Tall", lineCount: 3, size: 76 },
};

/** Clamps a cell's `data-grid-cell-content` to its row's lines (static, so Tailwind sees it). */
export const CELL_CONTENT_CLAMP: Record<RowHeight, string> = {
  "extra-tall": "**:data-[slot=data-grid-cell-content]:line-clamp-4",
  medium: "**:data-[slot=data-grid-cell-content]:line-clamp-2",
  short: "**:data-[slot=data-grid-cell-content]:line-clamp-1",
  tall: "**:data-[slot=data-grid-cell-content]:line-clamp-3",
};

export const getCellKey = (rowId: string, columnId: string): string =>
  `${rowId}${CELL_KEY_SEPARATOR}${columnId}`;

/** Whether two positions name the same cell (`false` when either is missing). */
export const getIsSameCell = (
  a: CellPosition | null | undefined,
  b: CellPosition | null | undefined,
): boolean => Boolean(a && b && a.rowId === b.rowId && a.columnId === b.columnId);

/** The selection range from `anchor` to `focus`; a single cell when `focus` is omitted. */
export const getCellRange = (
  anchor: CellPosition,
  focus: CellPosition = anchor,
): CellSelectionRange => ({
  anchorColumnId: anchor.columnId,
  anchorRowId: anchor.rowId,
  focusColumnId: focus.columnId,
  focusRowId: focus.rowId,
});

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
export const getFocusedCellPosition = (
  ranges: readonly CellSelectionRange[],
): CellPosition | null => {
  const range = ranges.at(-1);
  return range ? { columnId: range.anchorColumnId, rowId: range.anchorRowId } : null;
};

/** The moving end of the most recent selection range. */
export const getSelectionEdgePosition = (
  ranges: readonly CellSelectionRange[],
): CellPosition | null => {
  const range = ranges.at(-1);
  return range ? { columnId: range.focusColumnId, rowId: range.focusRowId } : null;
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

type WindowedColumnEntry<TItem> =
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

/**
 * The rows to render: `total` contiguous rows from `start`, plus the `pinned` row (the edited
 * one, or -1). A pinned row next to the window moves it over a row (the overscan covers the far
 * edge), so the window stays contiguous; one further away renders apart from it.
 */
export const getRowWindowIndexes = ({
  pinned,
  start,
  total,
}: {
  pinned: number;
  start: number;
  total: number;
}): number[] => {
  let first = start;
  if (pinned !== -1 && pinned === start - 1) {
    first = pinned;
  } else if (pinned === start + total) {
    first = start + 1;
  }
  const indexes = Array.from({ length: total }, (_, offset) => first + offset);
  const isApart = pinned !== -1 && (pinned < first || pinned >= first + total);
  return isApart ? [...indexes, pinned].toSorted((a, b) => a - b) : indexes;
};

/**
 * The row rendered apart from the contiguous window (`getRowWindowIndexes`' pinned row, scrolled
 * away), or -1: the one past a gap at either end.
 */
export const getRowApartIndex = (rows: readonly { index: number }[]): number => {
  const [first, second] = rows;
  const [beforeLast, last] = rows.slice(-2);
  if (first && second && second.index - first.index > 1) {
    return first.index;
  }
  return beforeLast && last && last.index - beforeLast.index > 1 ? last.index : -1;
};

/** A row component's key: its slot in the pool, or the one row displaced from its slot. */
export type RowKey = number | "displaced";

/**
 * Keys for the rendered rows (laid out by `getRowWindowIndexes`). They cycle through a pool the
 * window's size, so scrolling reuses row components. The row rendered apart keeps its own pooled
 * key wherever the grid scrolls, so the editor in it never remounts; the window row that would
 * share that key takes `"displaced"`.
 */
export const getRowKeys = (rows: readonly { index: number }[]): RowKey[] => {
  const apart = getRowApartIndex(rows);
  const poolSize = rows.length - (apart === -1 ? 0 : 1);
  return rows.map(({ index }) => {
    const key = index % poolSize;
    return apart !== -1 && index !== apart && key === apart % poolSize ? "displaced" : key;
  });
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
