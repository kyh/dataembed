"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import type { RowData, Table } from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range, Virtualizer } from "@tanstack/react-virtual";
import { PlusIcon } from "lucide-react";
import * as React from "react";

import { Skeleton } from "@repo/ui/components/skeleton";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "cn";

import type { UseDataGridReturn } from "../../hooks/use-data-grid";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import { getColumnWindowKey, parseColumnWindowKey } from "../../lib/data-grid-layout";
import type { ColumnWindow } from "../../lib/data-grid-types";
import type { ColumnMenuItemsRenderer } from "./data-grid-column-header";
import { DataGridContextMenu } from "./data-grid-context-menu";
import { DataGridHeader } from "./data-grid-header";
import { DataGridPasteDialog } from "./data-grid-paste-dialog";
import { DataGridRow, DataGridRowContext } from "./data-grid-row";
import { DataGridSearch } from "./data-grid-search";

const VIEWPORT_OFFSET = 1;
const COLUMN_OVERSCAN = 2;
/** `onEndReached` fires once the last rendered row is this close to the last loaded one. */
const END_REACHED_THRESHOLD = 10;
const SKELETON_ROW_COUNT = 8;

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;
type GridVirtualizer = Virtualizer<HTMLDivElement, Element>;
type GridRows<TData extends RowData> = ReturnType<GridTable<TData>["getRowModel"]>["rows"];

export interface DataGridProps<TData extends RowData> extends UseDataGridReturn<TData> {
  className?: string;
  /** Rendered in the body when there are no rows and nothing is loading. */
  emptyState?: React.ReactNode;
  /** Max height of the scroll area in px. Defaults to 600. */
  height?: number;
  /** First load: shows skeleton rows under the header. */
  isLoading?: boolean;
  /** Shows a "Loading more…" row under the last row while the next page loads. */
  isLoadingMore?: boolean;
  /**
   * Called when the rendered rows come within ten rows of the last loaded row, once per set of
   * loaded rows (a new page or a new query re-arms it) — fetch the next page here (pass it only
   * while there is one).
   */
  onEndReached?: () => void;
  /** Items appended to each data column's header menu ("Edit field", plugin actions, …). */
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  /** Grow columns to fill the width (disables column virtualization). */
  stretchColumns?: boolean;
}

interface ViewportInsets {
  end: number;
  start: number;
}

const EMPTY_INSETS: ViewportInsets = { end: 0, start: 0 };

/**
 * Measures the sticky header and footer so scrolling keeps the focused row clear of both. The
 * footer mounts with `onRowAdd`, so the measuring restarts when it comes or goes.
 */
const useViewportInsets = (
  dataGridRef: React.RefObject<HTMLDivElement | null>,
  headerRef: React.RefObject<HTMLDivElement | null>,
  footerRef: React.RefObject<HTMLDivElement | null>,
  hasFooter: boolean,
): ViewportInsets => {
  const [insets, setInsets] = React.useState(EMPTY_INSETS);

  React.useLayoutEffect(() => {
    const dataGrid = dataGridRef.current;
    if (!dataGrid) {
      return;
    }
    const header = headerRef.current;
    const footer = hasFooter ? footerRef.current : null;
    const measure = () => {
      const gridRect = dataGrid.getBoundingClientRect();
      const next: ViewportInsets = {
        end: footer ? gridRect.bottom - footer.getBoundingClientRect().top : 0,
        start: (header?.getBoundingClientRect().bottom ?? gridRect.top) - gridRect.top,
      };
      setInsets((previous) =>
        previous.start === next.start && previous.end === next.end ? previous : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [dataGrid, header, footer]) {
      if (element) {
        observer.observe(element);
      }
    }
    return () => observer.disconnect();
  }, [dataGridRef, footerRef, hasFooter, headerRef]);

  return insets;
};

interface RowVirtualizerParams {
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  insets: ViewportInsets;
  overscan: number;
  rowCount: number;
  rowSize: number;
  rowVirtualizerRef: React.RefObject<GridVirtualizer | null>;
}

/** Row virtualization: `overscan` rows on each side, shifted toward the scroll direction. */
const useRowVirtualizer = ({
  dataGridRef,
  insets,
  overscan,
  rowCount,
  rowSize,
  rowVirtualizerRef,
}: RowVirtualizerParams) => {
  const rangeExtractor = React.useCallback(
    ({ count, endIndex, overscan: rangeOverscan, startIndex }: Range) => {
      const direction = rowVirtualizerRef.current?.scrollDirection ?? null;
      let before = rangeOverscan;
      if (direction === "forward") {
        before = Math.ceil(rangeOverscan / 3);
      } else if (direction === "backward") {
        before = rangeOverscan * 2 - Math.ceil(rangeOverscan / 3);
      }
      const viewportHeight = rowVirtualizerRef.current?.scrollRect?.height ?? 0;
      const visibleCount =
        viewportHeight > 0 ? Math.ceil(viewportHeight / rowSize) + 1 : endIndex - startIndex + 1;
      const total = Math.min(count, visibleCount + rangeOverscan * 2);
      const start = Math.max(0, Math.min(startIndex - before, count - total));
      return Array.from({ length: total }, (_, offset) => start + offset);
    },
    [rowSize, rowVirtualizerRef],
  );

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual has no React Compiler safe API; remove once @tanstack/react-virtual ships one.
  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    estimateSize: () => rowSize,
    getScrollElement: () => dataGridRef.current,
    overscan,
    rangeExtractor,
    scrollPaddingEnd: insets.start + insets.end + VIEWPORT_OFFSET,
    scrollPaddingStart: VIEWPORT_OFFSET,
  });

  // Rows aren't measured in the DOM: they are `rowSize` tall, so a new size re-measures them all.
  const measuredRowSizeRef = React.useRef(rowSize);
  React.useLayoutEffect(() => {
    rowVirtualizerRef.current = rowVirtualizer;
    if (measuredRowSizeRef.current !== rowSize) {
      measuredRowSizeRef.current = rowSize;
      rowVirtualizer.measure();
    }
  });

  return rowVirtualizer;
};

interface ColumnVirtualizerParams<TData extends RowData> {
  columnVirtualizerRef: React.RefObject<GridVirtualizer | null>;
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  enabled: boolean;
  isRtl: boolean;
  table: GridTable<TData>;
}

/** Virtualizes the unpinned columns; the focused and edited columns always stay mounted. */
const useColumnWindow = <TData extends RowData>({
  columnVirtualizerRef,
  dataGridRef,
  enabled,
  isRtl,
  table,
}: ColumnVirtualizerParams<TData>) => {
  const startColumns = table.getStartVisibleLeafColumns();
  const centerColumns = table.getCenterVisibleLeafColumns();
  const startWidth = table.getStartTotalSize();
  const centerWidth = table.getCenterTotalSize();
  const endWidth = table.getEndTotalSize();
  const centerColumnsRef = useValueAsRef(centerColumns);

  const rangeExtractor = React.useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      for (const columnId of [
        table.getFocusedCell()?.column.id,
        table.getEditingCell()?.columnId,
      ]) {
        const index = columnId
          ? centerColumnsRef.current.findIndex((column) => column.id === columnId)
          : -1;
        if (index !== -1 && !indexes.includes(index)) {
          indexes.push(index);
        }
      }
      return indexes.toSorted((a, b) => a - b);
    },
    [centerColumnsRef, table],
  );

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual has no React Compiler safe API; remove once @tanstack/react-virtual ships one.
  const columnVirtualizer = useVirtualizer({
    count: centerColumns.length,
    enabled,
    estimateSize: (index) => centerColumns[index]?.getSize() ?? 0,
    getItemKey: (index) => centerColumns[index]?.id ?? index,
    getScrollElement: () => dataGridRef.current,
    horizontal: true,
    isRtl,
    overscan: COLUMN_OVERSCAN,
    paddingStart: startWidth,
    rangeExtractor,
    scrollPaddingEnd: endWidth + VIEWPORT_OFFSET,
    scrollPaddingStart: startWidth + VIEWPORT_OFFSET,
  });

  React.useLayoutEffect(() => {
    columnVirtualizerRef.current = columnVirtualizer;
  });

  const items = columnVirtualizer.getVirtualItems();
  const columnWindowKey =
    enabled && (centerColumns.length === 0 || items.length > 0)
      ? getColumnWindowKey({
          centerCount: centerColumns.length,
          centerEnd: startWidth + centerWidth,
          centerStart: startWidth,
          items,
          startCount: startColumns.length,
        })
      : "";
  const columnWindow = React.useMemo(
    () => parseColumnWindowKey(columnWindowKey),
    [columnWindowKey],
  );

  return { columnVirtualizer, columnWindow };
};

/**
 * Calls `onEndReached` when the last rendered row nears the end, once per `rows` array: the same
 * number of rows from a new query (say, after a sort change) is a new array, so it fires again.
 */
const useEndReached = <TData extends RowData>(
  onEndReached: (() => void) | undefined,
  lastRenderedIndex: number,
  rows: GridRows<TData>,
  isLoadingMore: boolean,
) => {
  const onEndReachedRef = useValueAsRef(onEndReached);
  const firedForRowsRef = React.useRef<GridRows<TData> | null>(null);
  const hasHandler = onEndReached !== undefined;

  React.useEffect(() => {
    const isNearEnd =
      rows.length > 0 && lastRenderedIndex >= rows.length - 1 - END_REACHED_THRESHOLD;
    if (!hasHandler || isLoadingMore || !isNearEnd || firedForRowsRef.current === rows) {
      return;
    }
    firedForRowsRef.current = rows;
    onEndReachedRef.current?.();
  }, [hasHandler, isLoadingMore, lastRenderedIndex, onEndReachedRef, rows]);
};

const SkeletonRows = ({ rowSize, width }: { rowSize: number; width: number }) => (
  <div data-slot="data-grid-skeleton-rows" className="absolute inset-x-0 top-0 flex flex-col">
    {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
      <div
        key={index}
        className="flex items-center border-b px-3"
        style={{ height: rowSize, width }}
      >
        <Skeleton className="h-4 w-full" />
      </div>
    ))}
  </div>
);

const LoadingMoreRow = ({ rowSize, top }: { rowSize: number; top: number }) => (
  <div
    role="status"
    data-slot="data-grid-loading-more"
    className="absolute inset-s-0 flex items-center gap-2 px-3 text-sm text-muted-foreground"
    style={{ height: rowSize, top }}
  >
    <Spinner className="size-3.5" />
    Loading more…
  </div>
);

interface AddRowFooterProps {
  footerRef: React.RefObject<HTMLDivElement | null>;
  onRowAdd: NonNullable<UseDataGridReturn<RowData>["onRowAdd"]>;
  rowIndex: number;
  width: number;
}

const AddRowFooter = ({ footerRef, onRowAdd, rowIndex, width }: AddRowFooterProps) => {
  const onClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      void onRowAdd(event);
    },
    [onRowAdd],
  );
  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void onRowAdd(event);
      }
    },
    [onRowAdd],
  );

  return (
    <div
      role="rowgroup"
      data-slot="data-grid-footer"
      ref={footerRef}
      className="sticky bottom-0 z-30 grid border-t bg-background"
    >
      <div role="row" aria-rowindex={rowIndex} tabIndex={-1} className="flex w-full">
        <div
          role="gridcell"
          tabIndex={0}
          className="relative flex h-9 grow items-center bg-muted/30 transition-colors hover:bg-muted/50 focus:bg-muted/50 focus:outline-none"
          style={{ minWidth: width, width }}
          onClick={onClick}
          onKeyDown={onKeyDown}
        >
          <div className="sticky inset-s-0 flex items-center gap-2 px-3 text-muted-foreground">
            <PlusIcon className="size-3.5" />
            <span className="text-sm">Add row</span>
          </div>
        </div>
      </div>
    </div>
  );
};

const preventDefault = (event: React.SyntheticEvent) => event.preventDefault();

interface VirtualRowsProps<TData extends RowData> {
  columnWindow: ColumnWindow | null;
  isScrolling: boolean;
  leafColumns: ReturnType<GridTable<TData>["getAllLeafColumns"]>;
  rows: GridRows<TData>;
  virtualRows: ReturnType<GridVirtualizer["getVirtualItems"]>;
}

const VirtualRows = <TData extends RowData>({
  columnWindow,
  isScrolling,
  leafColumns,
  rows,
  virtualRows,
}: VirtualRowsProps<TData>) =>
  virtualRows.map((virtualItem) => {
    const row = rows[virtualItem.index];
    return row ? (
      <DataGridRow
        // Keys cycle through a fixed pool so scrolling reuses row components.
        key={virtualItem.index % virtualRows.length}
        row={row}
        leafColumns={leafColumns}
        virtualItem={virtualItem}
        columnWindow={columnWindow}
        isScrolling={isScrolling}
      />
    ) : null;
  });

interface DataGridBodyProps<TData extends RowData> extends VirtualRowsProps<TData> {
  bodyProps: React.ComponentProps<"div">;
  isLoadingMore: boolean;
  rowContext: React.ComponentProps<typeof DataGridRowContext>["value"];
  rowSize: number;
  rowsHeight: number;
  showSkeleton: boolean;
  totalWidth: number;
}

const DataGridBody = <TData extends RowData>({
  bodyProps,
  isLoadingMore,
  rowContext,
  rowSize,
  rowsHeight,
  showSkeleton,
  totalWidth,
  ...rowsProps
}: DataGridBodyProps<TData>) => {
  let extraHeight = 0;
  if (showSkeleton) {
    extraHeight = rowSize * SKELETON_ROW_COUNT;
  } else if (isLoadingMore) {
    extraHeight = rowSize;
  }

  return (
    <div
      role="rowgroup"
      data-slot="data-grid-body"
      {...bodyProps}
      className="relative grid"
      style={{ ...bodyProps.style, height: `${rowsHeight + extraHeight}px` }}
    >
      <DataGridRowContext value={rowContext}>
        <VirtualRows {...rowsProps} />
      </DataGridRowContext>
      {showSkeleton ? <SkeletonRows rowSize={rowSize} width={totalWidth} /> : null}
      {isLoadingMore && rowsProps.rows.length > 0 ? (
        <LoadingMoreRow rowSize={rowSize} top={rowsHeight} />
      ) : null}
    </div>
  );
};

const DataGridViewport = <TData extends RowData>({
  adjustLayout,
  columnSizeVars,
  columnVirtualizerRef,
  completePendingFocus,
  dataGridBodyProps,
  dataGridRef,
  dir,
  emptyState,
  footerRef,
  headerRef,
  height = 600,
  isLoading = false,
  isLoadingMore = false,
  onEndReached,
  onRowAdd,
  overscan,
  renderColumnMenuItems,
  rowVirtualizerRef,
  stretchColumns = false,
  table,
}: Omit<DataGridProps<TData>, "className">) => {
  const { rows } = table.getRowModel();
  const rowSize = table.getRowSize();
  const leafColumns = table.getAllLeafColumns();
  const headerGroups = table.getHeaderGroups();
  const addRow = table.getIsReadOnly() ? undefined : onRowAdd;
  const insets = useViewportInsets(dataGridRef, headerRef, footerRef, addRow !== undefined);
  const rowVirtualizer = useRowVirtualizer({
    dataGridRef,
    insets,
    overscan,
    rowCount: rows.length,
    rowSize,
    rowVirtualizerRef,
  });
  const { columnVirtualizer, columnWindow } = useColumnWindow({
    columnVirtualizerRef,
    dataGridRef,
    enabled: !stretchColumns && headerGroups.length === 1,
    isRtl: dir === "rtl",
    table,
  });
  const isScrolling = rowVirtualizer.isScrolling || columnVirtualizer.isScrolling;

  // Rows and columns mount here as the virtualizers move: a cell focus waited for may be in now.
  useIsoLayoutEffect(() => completePendingFocus());
  const deferredIsScrolling = React.useDeferredValue(isScrolling);

  useEndReached(
    onEndReached,
    rowVirtualizer.getVirtualItems().at(-1)?.index ?? -1,
    rows,
    isLoadingMore,
  );

  // Keyed by content so the row context (and every memoized row) only changes when it must.
  const readOnlyColumnKey = leafColumns
    .filter((column) => !column.getCanEdit())
    .map((column) => column.id)
    .join("\u0000");
  const readOnlyColumnIds = React.useMemo(
    () => new Set(readOnlyColumnKey.split("\u0000")),
    [readOnlyColumnKey],
  );
  const rowContext = React.useMemo(
    () => ({ adjustLayout, readOnlyColumnIds, stretchColumns }),
    [adjustLayout, readOnlyColumnIds, stretchColumns],
  );

  const totalWidth = table.getTotalSize();
  const showEmptyState = !isLoading && rows.length === 0 && emptyState !== undefined;

  return (
    <div
      role="grid"
      aria-label="Data grid"
      aria-rowcount={rows.length + 1 + (addRow ? 1 : 0)}
      aria-colcount={table.getVisibleLeafColumns().length}
      aria-busy={isLoading || isLoadingMore || undefined}
      aria-multiselectable="true"
      data-slot="data-grid"
      tabIndex={0}
      ref={dataGridRef}
      className="relative isolate grid overflow-auto rounded-md border select-none focus:outline-none"
      style={{ ...columnSizeVars, maxHeight: `${height}px` }}
      onContextMenu={preventDefault}
    >
      <DataGridHeader
        table={table}
        headerRef={headerRef}
        headerGroups={headerGroups}
        columnWindow={columnWindow}
        stretchColumns={stretchColumns}
        renderColumnMenuItems={renderColumnMenuItems}
      />
      <DataGridBody
        bodyProps={dataGridBodyProps}
        columnWindow={columnWindow}
        isLoadingMore={isLoadingMore}
        isScrolling={isScrolling || deferredIsScrolling}
        leafColumns={leafColumns}
        rowContext={rowContext}
        rows={rows}
        rowSize={rowSize}
        rowsHeight={rowVirtualizer.getTotalSize()}
        showSkeleton={isLoading && rows.length === 0}
        totalWidth={totalWidth}
        virtualRows={rowVirtualizer.getVirtualItems()}
      />
      {showEmptyState ? (
        <div
          data-slot="data-grid-empty"
          className="sticky inset-s-0 flex min-h-32 w-full items-center justify-center p-6 text-sm text-muted-foreground"
        >
          {emptyState}
        </div>
      ) : null}
      {addRow ? (
        <AddRowFooter
          footerRef={footerRef}
          onRowAdd={addRow}
          rowIndex={rows.length + 2}
          width={totalWidth}
        />
      ) : null}
    </div>
  );
};

/**
 * The data grid. Spread `useDataGrid()`'s result into it; layout props (height, loading and
 * empty states, infinite loading, column menu items) are passed alongside.
 */
export const DataGrid = <TData extends RowData>({ className, ...props }: DataGridProps<TData>) => (
  <div
    data-slot="data-grid-wrapper"
    dir={props.dir}
    className={cn("relative flex w-full flex-col", className)}
  >
    {props.table.options.enableSearch ? <DataGridSearch table={props.table} /> : null}
    <DataGridContextMenu table={props.table} dataGridRef={props.dataGridRef} />
    <DataGridPasteDialog table={props.table} />
    <DataGridViewport {...props} />
  </div>
);
