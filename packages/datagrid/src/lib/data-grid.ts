import type { DataGridFeatures, DataGridTable } from "./data-grid-features";
import type { Column, RowData } from "@tanstack/react-table";
import {
  BaselineIcon,
  CalendarIcon,
  CheckSquareIcon,
  File,
  FileArchive,
  FileAudio,
  FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  HashIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  Presentation,
  TextInitialIcon,
} from "lucide-react";
import type * as React from "react";
import { z } from "zod";
import type {
  CellOpts,
  CellPosition,
  CellValue,
  Direction,
  FileCellData,
  RowHeightValue,
} from "./data-grid-types";

type ColumnDefTemplate<TProps extends object> = ((props: TProps) => React.ReactNode) | string;

export const isColumnDefRenderer = <TTemplate extends ColumnDefTemplate<never>>(
  template: TTemplate | undefined,
): template is Exclude<TTemplate, string> => typeof template === "function";

export const flexRender = <TProps extends object>(
  Comp: ColumnDefTemplate<TProps> | undefined,
  props: TProps,
): React.ReactNode => (isColumnDefRenderer(Comp) ? Comp(props) : Comp);

export const fileCellDataSchema: z.ZodType<FileCellData> = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  type: z.string(),
  url: z.string().optional(),
});

export const cellVariantSchema: z.ZodType<CellOpts["variant"]> = z.enum([
  "short-text",
  "long-text",
  "number",
  "select",
  "multi-select",
  "checkbox",
  "date",
  "url",
  "verdict",
  "file",
]);

/**
 * Boundary parsers from a row's raw cell value to each variant's working
 * value. Well-formed values pass through unchanged; malformed ones fall back
 * to the variant's empty value instead of flowing through mistyped.
 */
/* oxlint-disable promise/prefer-await-to-then -- zod's `.catch` is a parse fallback, not a promise */
export const textCellValue = z.string().catch("");
export const numberCellValue = z.number().nullable().catch(null);
export const booleanCellValue = z.boolean().catch(false);
export const multiSelectCellValue = z.array(z.string()).catch([]);
export const dateCellValue = z.union([z.string(), z.date()]).catch("");
export const fileCellValue = z.array(fileCellDataSchema).catch([]);
/* oxlint-enable promise/prefer-await-to-then */

/**
 * Reads a cell's raw value straight off the row object — stable across
 * renders, unlike `cell.getValue()`, so memo comparators can rely on identity.
 */
export const getRowCellValue = <TData extends RowData>(row: TData, columnId: string): CellValue =>
  // SAFETY: grid rows are objects keyed by column id holding cell values —
  // the same contract accessorKey-based columns read from.
  (row as Record<string, CellValue>)[columnId];

export const matchSelectOption = (
  value: string,
  options: { value: string; label: string }[],
): string | undefined =>
  options.find(
    (o) =>
      o.value === value ||
      o.value.toLowerCase() === value.toLowerCase() ||
      o.label.toLowerCase() === value.toLowerCase(),
  )?.value;

export const getCellKey = (rowKey: number | string, columnId: string) => `${rowKey}:${columnId}`;

export const parseCellKey = (cellKey: string): Required<CellPosition> => {
  const [rowIndexStr, columnId] = cellKey.split(":");
  if (rowIndexStr && columnId) {
    const rowIndex = Math.trunc(Number(rowIndexStr));
    if (!Number.isNaN(rowIndex)) {
      return { columnId, rowIndex };
    }
  }
  return { columnId: "", rowIndex: 0 };
};

export const getRowHeightValue = (rowHeight: RowHeightValue): number => {
  const rowHeightMap = {
    "extra-tall": 96,
    medium: 56,
    short: 36,
    tall: 76,
  } satisfies Record<RowHeightValue, number>;

  return rowHeightMap[rowHeight];
};

export const getLineCount = (rowHeight: RowHeightValue): number => {
  const lineCountMap = {
    "extra-tall": 4,
    medium: 2,
    short: 1,
    tall: 3,
  } satisfies Record<RowHeightValue, number>;

  return lineCountMap[rowHeight];
};

export const getColumnBorderVisibility = <TData extends RowData>(params: {
  column: Column<DataGridFeatures, TData>;
  nextColumn?: Column<DataGridFeatures, TData>;
  isLastColumn: boolean;
}) => {
  const { column, nextColumn, isLastColumn } = params;

  const isPinned = column.getIsPinned();
  const isFirstRightPinnedColumn = isPinned === "end" && column.getIsFirstColumn("end");
  const isLastRightPinnedColumn = isPinned === "end" && column.getIsLastColumn("end");

  const nextIsPinned = nextColumn?.getIsPinned();
  const isBeforeRightPinned = nextIsPinned === "end" && nextColumn?.getIsFirstColumn("end");

  const showEndBorder = !isBeforeRightPinned && (isLastColumn || !isLastRightPinnedColumn);

  const showStartBorder = isFirstRightPinnedColumn;

  return {
    showEndBorder,
    showStartBorder,
  };
};

const START_EDGE_SHADOW = "4px 0 4px -4px var(--border) inset";
const END_EDGE_SHADOW = "-4px 0 4px -4px var(--border) inset";

const getPinnedEdgeShadow = (params: {
  isLastLeftPinnedColumn: boolean;
  isFirstRightPinnedColumn: boolean;
  isRtl: boolean;
}): string | undefined => {
  const { isLastLeftPinnedColumn, isFirstRightPinnedColumn, isRtl } = params;
  if (isLastLeftPinnedColumn) {
    return isRtl ? START_EDGE_SHADOW : END_EDGE_SHADOW;
  }
  if (isFirstRightPinnedColumn) {
    return isRtl ? END_EDGE_SHADOW : START_EDGE_SHADOW;
  }
  return undefined;
};

export const getColumnPinningStyle = <TData extends RowData>(params: {
  column: Column<DataGridFeatures, TData>;
  withBorder?: boolean;
  dir?: Direction;
}): React.CSSProperties => {
  const { column, withBorder = false, dir = "ltr" } = params;

  const isPinned = column.getIsPinned();
  const isLastLeftPinnedColumn = isPinned === "start" && column.getIsLastColumn("start");
  const isFirstRightPinnedColumn = isPinned === "end" && column.getIsFirstColumn("end");

  const isRtl = dir === "rtl";

  const leftPosition = isPinned === "start" ? `${column.getStart("start")}px` : undefined;
  const rightPosition = isPinned === "end" ? `${column.getAfter("end")}px` : undefined;

  return {
    background: isPinned ? "var(--background)" : "var(--background)",
    boxShadow: withBorder
      ? getPinnedEdgeShadow({ isFirstRightPinnedColumn, isLastLeftPinnedColumn, isRtl })
      : undefined,
    left: isRtl ? rightPosition : leftPosition,
    opacity: isPinned ? 0.97 : 1,
    position: isPinned ? "sticky" : "relative",
    right: isRtl ? leftPosition : rightPosition,
    width: column.getSize(),
    zIndex: isPinned ? 1 : undefined,
  };
};

export const getScrollDirection = (
  direction: string,
): "left" | "right" | "home" | "end" | undefined => {
  if (
    direction === "left" ||
    direction === "right" ||
    direction === "home" ||
    direction === "end"
  ) {
    return direction;
  }
  if (direction === "pageleft") {
    return "left";
  }
  if (direction === "pageright") {
    return "right";
  }
  return undefined;
};

export const scrollCellIntoView = <TData extends RowData>(params: {
  container: HTMLDivElement;
  targetCell: HTMLDivElement;
  tableRef: React.RefObject<DataGridTable<TData> | null>;
  viewportOffset: number;
  direction?: "left" | "right" | "home" | "end";
  isRtl: boolean;
}): void => {
  const { container, targetCell, tableRef, direction, viewportOffset, isRtl } = params;

  const containerRect = container.getBoundingClientRect();
  const cellRect = targetCell.getBoundingClientRect();

  const hasNegativeScroll = container.scrollLeft < 0;
  const isActuallyRtl = isRtl || hasNegativeScroll;

  const currentTable = tableRef.current;
  const leftPinnedColumns = currentTable?.getStartVisibleLeafColumns() ?? [];
  const rightPinnedColumns = currentTable?.getEndVisibleLeafColumns() ?? [];

  const leftPinnedWidth = leftPinnedColumns.reduce((sum, c) => sum + c.getSize(), 0);
  const rightPinnedWidth = rightPinnedColumns.reduce((sum, c) => sum + c.getSize(), 0);

  const viewportLeft = isActuallyRtl
    ? containerRect.left + rightPinnedWidth + viewportOffset
    : containerRect.left + leftPinnedWidth + viewportOffset;
  const viewportRight = isActuallyRtl
    ? containerRect.right - leftPinnedWidth - viewportOffset
    : containerRect.right - rightPinnedWidth - viewportOffset;

  const isFullyVisible = cellRect.left >= viewportLeft && cellRect.right <= viewportRight;

  if (isFullyVisible) {
    return;
  }

  const isClippedLeft = cellRect.left < viewportLeft;
  const isClippedRight = cellRect.right > viewportRight;

  let scrollDelta = 0;

  if (direction) {
    const shouldScrollRight = isActuallyRtl
      ? direction === "right" || direction === "home"
      : direction === "right" || direction === "end";

    scrollDelta = shouldScrollRight
      ? cellRect.right - viewportRight
      : -(viewportLeft - cellRect.left);
  } else if (isClippedRight) {
    scrollDelta = cellRect.right - viewportRight;
  } else if (isClippedLeft) {
    scrollDelta = -(viewportLeft - cellRect.left);
  }

  container.scrollLeft += scrollDelta;
};

export const getIsInPopover = (element: EventTarget | null): boolean =>
  element instanceof Element &&
  (element.closest("[data-grid-cell-editor]") ||
    element.closest("[data-grid-popover]") ||
    element.closest("[data-grid-chat]")) !== null;

export const getColumnVariant = (
  variant?: CellOpts["variant"],
): {
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  label: string;
} | null => {
  switch (variant) {
    case "short-text": {
      return { icon: BaselineIcon, label: "Short text" };
    }
    case "long-text": {
      return { icon: TextInitialIcon, label: "Long text" };
    }
    case "number": {
      return { icon: HashIcon, label: "Number" };
    }
    case "url": {
      return { icon: LinkIcon, label: "URL" };
    }
    case "checkbox": {
      return { icon: CheckSquareIcon, label: "Checkbox" };
    }
    case "select": {
      return { icon: ListIcon, label: "Select" };
    }
    case "multi-select": {
      return { icon: ListChecksIcon, label: "Multi-select" };
    }
    case "date": {
      return { icon: CalendarIcon, label: "Date" };
    }
    case "file": {
      return { icon: FileIcon, label: "File" };
    }
    default: {
      return null;
    }
  }
};

export const getUrlHref = (urlString: string): string => {
  if (!urlString || urlString.trim() === "") {
    return "";
  }

  const trimmed = urlString.trim();

  // Reject dangerous protocols (extra safety, though our http:// prefix would neutralize them)
  if (/^(?:javascript|data|vbscript|file):/iu.test(trimmed)) {
    return "";
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }

  return `http://${trimmed}`;
};

export const parseLocalDate = (dateStr: string | Date | null | undefined): Date | null => {
  if (!dateStr) {
    return null;
  }
  if (dateStr instanceof Date) {
    return dateStr;
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  // Verify date wasn't auto-corrected (e.g. Feb 30 -> Mar 1)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
};

export const formatDateToString = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

// Locale is pinned so server and client render the same string — an
// unqualified toLocaleDateString() follows the runtime locale and mismatches on
// hydration — and the formatter is module-level so it isn't rebuilt per cell in
// a virtualised grid. The zone is deliberately left to the runtime:
// parseLocalDate builds the Date from local calendar parts, so formatting it in
// a fixed zone would shift the displayed day.
const displayDateFormatter = new Intl.DateTimeFormat("en-US");

export const formatDateForDisplay = (dateStr: string | Date | null | undefined): string => {
  if (!dateStr) {
    return "";
  }
  const date = parseLocalDate(dateStr);
  if (!date) {
    return dateStr instanceof Date ? "" : dateStr;
  }
  return displayDateFormatter.format(date);
};

export const formatFileSize = (bytes: number): string => {
  if (bytes <= 0 || !Number.isFinite(bytes)) {
    return "0 B";
  }
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${Number((bytes / k ** i).toFixed(1))} ${sizes[i]}`;
};

export const getFileIcon = (type: string): React.ComponentType<React.SVGProps<SVGSVGElement>> => {
  if (type.startsWith("image/")) {
    return FileImage;
  }
  if (type.startsWith("video/")) {
    return FileVideo;
  }
  if (type.startsWith("audio/")) {
    return FileAudio;
  }
  if (type.includes("pdf")) {
    return FileText;
  }
  if (type.includes("zip") || type.includes("rar")) {
    return FileArchive;
  }
  if (type.includes("word") || type.includes("document") || type.includes("doc")) {
    return FileText;
  }
  if (type.includes("sheet") || type.includes("excel") || type.includes("xls")) {
    return FileSpreadsheet;
  }
  if (type.includes("presentation") || type.includes("powerpoint") || type.includes("ppt")) {
    return Presentation;
  }
  return File;
};
