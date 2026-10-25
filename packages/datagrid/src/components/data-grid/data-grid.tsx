"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range, Virtualizer } from "@tanstack/react-virtual";
import { PlusIcon } from "lucide-react";
import * as React from "react";

import { Skeleton } from "@repo/ui/components/skeleton";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "cn";

import type { UseDataGridReturn } from "../../hooks/use-data-grid";
import { getColumnsWidth } from "../../lib/data-grid-columns";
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
const SCROLL_JUMP_EXIT_ROWS_PER_COMMIT = 2;
const DEFAULT_END_REACHED_THRESHOLD = 10;
const SKELETON_ROW_COUNT = 8;

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;
type GridVirtualizer = Virtualizer<HTMLDivElement, Element>;

export interface DataGridProps<TData extends RowData>
  extends UseDataGridReturn<TData>, Omit<React.ComponentProps<"div">, "dir"> {
  /** Rendered while rows are selected, e.g. a `DataGridActionBar` with bulk actions. */
  actionBar?: React.ReactNode;
  /** Rendered in the body when there are no rows and nothing is loading. */
  emptyState?: React.ReactNode;
  /** How many rows from the end `onEndReached` fires. Defaults to 10. */
  endReachedThreshold?: number;
  /** Max height of the scroll area in px. Defaults to 600. */
  height?: number;
  /** First load: shows skeleton rows under the header. */
  isLoading?: boolean;
  /** Shows a "Loading more…" row under the last row while the next page loads. */
  isLoadingMore?: boolean;
  /**
   * Called once per row count when the rendered rows come within `endReachedThreshold` of the
   * last loaded row — fetch the next page here (pass it only while there is one).
   */
  onEndReached?: () => void;
  /** Items appended to each data column's header menu ("Edit field", plugin actions, …). */
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  /** Grow columns to fill the width (disables column virtualization). */
  stretchColumns?: boolean;
}

interface ViewportInsets {
  end: number;
  headerHeight: number;
  start: number;
}

const EMPTY_INSETS: ViewportInsets = { end: 0, headerHeight: 0, start: 0 };

/** Measures the header and footer so scrolling keeps the focused row clear of both. */
const useViewportInsets = (
  dataGridRef: React.RefObject<HTMLDivElement | null>,
  headerRef: React.RefObject<HTMLDivElement | null>,
  footerRef: React.RefObject<HTMLDivElement | null>,
  layoutKey: string,
): ViewportInsets => {
  const [insets, setInsets] = React.useState(EMPTY_INSETS);

  useIsoLayoutEffect(() => {
    const dataGrid = dataGridRef.current;
    if (!dataGrid) {
      return;
    }
    const measure = () => {
      const gridRect = dataGrid.getBoundingClientRect();
      const next: ViewportInsets = {
        end: gridRect.bottom - (footerRef.current?.getBoundingClientRect().top ?? gridRect.bottom),
        headerHeight: headerRef.current?.offsetHeight ?? 0,
        start: (headerRef.current?.getBoundingClientRect().bottom ?? gridRect.top) - gridRect.top,
      };
      setInsets((previous) =>
        previous.start === next.start &&
        previous.end === next.end &&
        previous.headerHeight === next.headerHeight
          ? previous
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [dataGrid, headerRef.current, footerRef.current]) {
      if (element) {
        observer.observe(element);
      }
    }
    return () => observer.disconnect();
  }, [dataGridRef, footerRef, headerRef, layoutKey]);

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

/**
 * Row virtualization with two scroll modes: normal scrolling renders `overscan` rows biased
 * toward the scroll direction; jumping (dragging the scrollbar) renders only visible rows and
 * pins them, so the grid keeps up instead of flashing blank.
 */
const useRowVirtualizer = ({
  dataGridRef,
  insets,
  overscan,
  rowCount,
  rowSize,
  rowVirtualizerRef,
}: RowVirtualizerParams) => {
  const isScrollJumpingRef = React.useRef(false);
  const rangeExtractor = React.useCallback(
    ({ count, endIndex, overscan: rangeOverscan, startIndex }: Range) => {
      const effectiveOverscan = isScrollJumpingRef.current ? 0 : rangeOverscan;
      const direction = rowVirtualizerRef.current?.scrollDirection ?? null;
      let before = effectiveOverscan;
      if (direction === "forward") {
        before = Math.ceil(effectiveOverscan / 3);
      } else if (direction === "backward") {
        before = effectiveOverscan * 2 - Math.ceil(effectiveOverscan / 3);
      }
      const viewportHeight = rowVirtualizerRef.current?.scrollRect?.height ?? 0;
      const visibleCount =
        viewportHeight > 0 ? Math.ceil(viewportHeight / rowSize) + 1 : endIndex - startIndex + 1;
      const total = Math.min(count, visibleCount + effectiveOverscan * 2);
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

  const scrollOffset = rowVirtualizer.scrollOffset ?? 0;
  const [committed, setCommitted] = React.useState({ isJumping: false, offset: 0 });
  const jumpRows = committed.isJumping ? SCROLL_JUMP_EXIT_ROWS_PER_COMMIT : overscan * 2;
  const isScrollJumping =
    rowVirtualizer.isScrolling && Math.abs(scrollOffset - committed.offset) > rowSize * jumpRows;

  useIsoLayoutEffect(() => {
    isScrollJumpingRef.current = isScrollJumping;
    rowVirtualizerRef.current = rowVirtualizer;
    if (committed.offset !== scrollOffset || committed.isJumping !== isScrollJumping) {
      setCommitted({ isJumping: isScrollJumping, offset: scrollOffset });
    }
  });

  return { isScrollJumping, rowVirtualizer, scrollOffset };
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
  const startWidth = getColumnsWidth(startColumns);
  const centerWidth = getColumnsWidth(centerColumns);
  const endWidth = getColumnsWidth(table.getEndVisibleLeafColumns());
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

  useIsoLayoutEffect(() => {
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

/** Calls `onEndReached` once per row count when the last rendered row nears the end. */
const useEndReached = (
  onEndReached: (() => void) | undefined,
  lastRenderedIndex: number,
  rowCount: number,
  threshold: number,
  isLoadingMore: boolean,
) => {
  const onEndReachedRef = useValueAsRef(onEndReached);
  const firedForRowCountRef = React.useRef(-1);
  const hasHandler = onEndReached !== undefined;

  React.useEffect(() => {
    const isNearEnd = rowCount > 0 && lastRenderedIndex >= rowCount - 1 - threshold;
    if (!hasHandler || isLoadingMore || !isNearEnd || firedForRowCountRef.current === rowCount) {
      return;
    }
    firedForRowCountRef.current = rowCount;
    onEndReachedRef.current?.();
  }, [hasHandler, isLoadingMore, lastRenderedIndex, onEndReachedRef, rowCount, threshold]);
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
  rows: ReturnType<GridTable<TData>["getRowModel"]>["rows"];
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
  headerHeight: number;
  isLoadingMore: boolean;
  isScrollJumping: boolean;
  rowContext: React.ComponentProps<typeof DataGridRowContext>["value"];
  rowSize: number;
  rowsHeight: number;
  scrollOffset: number;
  showSkeleton: boolean;
  totalWidth: number;
}

const DataGridBody = <TData extends RowData>({
  bodyProps,
  headerHeight,
  isLoadingMore,
  isScrollJumping,
  rowContext,
  rowSize,
  rowsHeight,
  scrollOffset,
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
      <div
        data-slot="data-grid-rows"
        data-pinned={isScrollJumping ? "" : undefined}
        className="relative h-0 data-pinned:sticky"
        style={
          isScrollJumping
            ? { top: headerHeight, transform: `translateY(${-scrollOffset}px)` }
            : undefined
        }
      >
        <DataGridRowContext value={rowContext}>
          <VirtualRows {...rowsProps} />
        </DataGridRowContext>
      </div>
      {showSkeleton ? <SkeletonRows rowSize={rowSize} width={totalWidth} /> : null}
      {isLoadingMore && rowsProps.rows.length > 0 ? (
        <LoadingMoreRow rowSize={rowSize} top={rowsHeight} />
      ) : null}
    </div>
  );
};

type DataGridViewportProps<TData extends RowData> = Omit<
  DataGridProps<TData>,
  "actionBar" | "className" | "height" | "stretchColumns"
> &
  Required<Pick<DataGridProps<TData>, "height" | "stretchColumns">>;

const DataGridViewport = <TData extends RowData>({
  adjustLayout,
  columnSizeVars,
  columnVirtualizerRef,
  dataGridBodyProps,
  dataGridRef,
  dir,
  emptyState,
  endReachedThreshold = DEFAULT_END_REACHED_THRESHOLD,
  footerRef,
  headerRef,
  height,
  isLoading = false,
  isLoadingMore = false,
  onEndReached,
  onRowAdd,
  overscan,
  renderColumnMenuItems,
  rowMapRef,
  rowVirtualizerRef,
  stretchColumns,
  table,
}: DataGridViewportProps<TData>) => {
  const { rows } = table.getRowModel();
  const rowSize = table.getRowSize();
  const leafColumns = table.getAllLeafColumns();
  const headerGroups = table.getHeaderGroups();
  const addRow = table.getIsReadOnly() ? undefined : onRowAdd;
  const insets = useViewportInsets(
    dataGridRef,
    headerRef,
    footerRef,
    `${rows.length}:${rowSize}:${Boolean(addRow)}:${isLoadingMore}`,
  );
  const { isScrollJumping, rowVirtualizer, scrollOffset } = useRowVirtualizer({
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
  const deferredIsScrolling = React.useDeferredValue(isScrolling);

  const { columnOrder, columnPinning, columnSizing, columnVisibility, rowHeight, sorting } =
    table.state;
  useIsoLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      rowVirtualizer.measure();
      columnVirtualizer.measure();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    columnOrder,
    columnPinning,
    columnSizing,
    columnVirtualizer,
    columnVisibility,
    rowHeight,
    rowVirtualizer,
    sorting,
  ]);

  useEndReached(
    onEndReached,
    rowVirtualizer.getVirtualItems().at(-1)?.index ?? -1,
    rows.length,
    endReachedThreshold,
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
    () => ({ adjustLayout, readOnlyColumnIds, rowMapRef, stretchColumns }),
    [adjustLayout, readOnlyColumnIds, rowMapRef, stretchColumns],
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
        headerHeight={insets.headerHeight}
        isLoadingMore={isLoadingMore}
        isScrolling={isScrolling || deferredIsScrolling}
        isScrollJumping={isScrollJumping}
        leafColumns={leafColumns}
        rowContext={rowContext}
        rows={rows}
        rowSize={rowSize}
        rowsHeight={rowVirtualizer.getTotalSize()}
        scrollOffset={scrollOffset}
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

const ActionBarSlot = <TData extends RowData>({
  actionBar,
  table,
}: {
  actionBar: React.ReactNode;
  table: GridTable<TData>;
}) => (
  <Subscribe
    source={table.atoms.rowSelection}
    selector={(rowSelection) => Object.keys(rowSelection).length > 0}
  >
    {(hasRowSelection) => (hasRowSelection ? actionBar : null)}
  </Subscribe>
);

/**
 * The data grid. Spread `useDataGrid()`'s result into it; layout props (height, loading and
 * empty states, infinite loading, action bar, column menu items) are passed alongside.
 */
export const DataGrid = <TData extends RowData>({
  actionBar,
  adjustLayout,
  className,
  columnSizeVars,
  columnVirtualizerRef,
  dataGridBodyProps,
  dataGridRef,
  dir,
  emptyState,
  endReachedThreshold,
  footerRef,
  headerRef,
  height = 600,
  isLoading,
  isLoadingMore,
  onEndReached,
  onRowAdd,
  overscan,
  renderColumnMenuItems,
  rowMapRef,
  rowVirtualizerRef,
  stretchColumns = false,
  table,
  ...props
}: DataGridProps<TData>) => (
  <div
    data-slot="data-grid-wrapper"
    dir={dir}
    {...props}
    className={cn("relative flex w-full flex-col", className)}
  >
    {table.options.enableSearch ? <DataGridSearch table={table} /> : null}
    <DataGridContextMenu table={table} dataGridRef={dataGridRef} />
    <DataGridPasteDialog table={table} />
    <DataGridViewport
      adjustLayout={adjustLayout}
      columnSizeVars={columnSizeVars}
      columnVirtualizerRef={columnVirtualizerRef}
      dataGridBodyProps={dataGridBodyProps}
      dataGridRef={dataGridRef}
      dir={dir}
      emptyState={emptyState}
      endReachedThreshold={endReachedThreshold}
      footerRef={footerRef}
      headerRef={headerRef}
      height={height}
      isLoading={isLoading}
      isLoadingMore={isLoadingMore}
      onEndReached={onEndReached}
      onRowAdd={onRowAdd}
      overscan={overscan}
      renderColumnMenuItems={renderColumnMenuItems}
      rowMapRef={rowMapRef}
      rowVirtualizerRef={rowVirtualizerRef}
      stretchColumns={stretchColumns}
      table={table}
    />
    {actionBar ? <ActionBarSlot table={table} actionBar={actionBar} /> : null}
  </div>
);
