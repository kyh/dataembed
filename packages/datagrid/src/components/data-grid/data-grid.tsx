"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import type { RowData, Table } from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range, Virtualizer } from "@tanstack/react-virtual";
import { PlusIcon } from "lucide-react";
import * as React from "react";

import type { ReadFailure } from "@repo/contract/failure";
import { pluralize } from "@repo/contract/text";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "cn";

import type { UseDataGridReturn } from "../../hooks/use-data-grid";
import { getDisplayColumns, getRowIndexById } from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import {
  getColumnWindowKey,
  getRowApartIndex,
  getRowKeys,
  getRowWindowIndexes,
} from "../../lib/data-grid-layout";
import { endReached } from "../../lib/data-grid-rows-status";
import type { EndLatch, GridRowsStatus } from "../../lib/data-grid-rows-status";
import type { ColumnWindow, RowAdd } from "../../lib/data-grid-types";
import { getBodyColumnLayouts, getColumnLayoutKey } from "./data-grid-column-cell";
import type { ColumnMenuItemsRenderer } from "./data-grid-column-header";
import { DataGridContextMenu } from "./data-grid-context-menu";
import { DataGridHeader } from "./data-grid-header";
import { DataGridPasteDialog } from "./data-grid-paste-dialog";
import { DataGridRow, DataGridRowContext } from "./data-grid-row";

const VIEWPORT_OFFSET = 1;
const ROW_OVERSCAN = 6;
const COLUMN_OVERSCAN = 2;
const SKELETON_ROW_COUNT = 8;

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;
type GridVirtualizer = Virtualizer<HTMLDivElement, Element>;
type GridRows<TData extends RowData> = ReturnType<GridTable<TData>["getRowModel"]>["rows"];
type GridVirtualItems = ReturnType<GridVirtualizer["getVirtualItems"]>;

export interface DataGridProps<TData extends RowData> extends UseDataGridReturn<TData> {
  /** Rendered in the body once every row is loaded and none came back; dimmed while replaced. */
  emptyState?: React.ReactNode;
  /** Max height of the scroll area in px. Defaults to 600. */
  height?: number;
  /** Items appended to each data column's header menu ("Edit field", plugin actions, …). */
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  /**
   * Where the rows stand: loading, failed, replaced by a changed query, or ready, with any more
   * pages the grid loads itself near the last loaded row. `ALL_ROWS_LOADED` for rows in hand.
   */
  status: GridRowsStatus;
}

interface ViewportInsets {
  end: number;
  start: number;
}

const EMPTY_INSETS: ViewportInsets = { end: 0, start: 0 };

/**
 * What `create` made at the last render with a different `key`: an equal key keeps its identity,
 * so the memoized rows and header reading it skip renders that would change nothing.
 */
const useKeyed = <TValue,>(key: string, create: () => TValue): TValue => {
  const [kept, setKept] = React.useState(() => ({ key, value: create() }));
  if (kept.key === key) {
    return kept.value;
  }
  const value = create();
  setKept({ key, value });
  return value;
};

/**
 * Measures the sticky header and footer so scrolling keeps the focused row clear of both. The
 * footer mounts while rows can be added, so the measuring restarts when it comes or goes.
 */
const useViewportInsets = (
  dataGridRef: React.RefObject<HTMLDivElement | null>,
  headerRef: React.RefObject<HTMLDivElement | null>,
  footerRef: React.RefObject<HTMLDivElement | null>,
  hasFooter: boolean,
): ViewportInsets => {
  const [insets, setInsets] = React.useState(EMPTY_INSETS);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- a ResizeObserver on the grid, its sticky header and its footer, first measured before paint: their sizes are the browser's layout to tell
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
  /** The row that stays rendered wherever the grid scrolls, or -1. */
  getPinnedRowIndex: () => number;
  insets: ViewportInsets;
  rowCount: number;
  rowSize: number;
  rowVirtualizerRef: React.RefObject<GridVirtualizer | null>;
}

/**
 * Row virtualization: `ROW_OVERSCAN` rows on each side, shifted toward the scroll direction, plus
 * the edited row, so its editor (and what the person typed) stays mounted while they scroll.
 */
const useRowVirtualizer = ({
  dataGridRef,
  getPinnedRowIndex,
  insets,
  rowCount,
  rowSize,
  rowVirtualizerRef,
}: RowVirtualizerParams) => {
  const rangeExtractor = React.useCallback(
    ({ count, endIndex, overscan, startIndex }: Range) => {
      const direction = rowVirtualizerRef.current?.scrollDirection ?? null;
      let before = overscan;
      if (direction === "forward") {
        before = Math.ceil(overscan / 3);
      } else if (direction === "backward") {
        before = overscan * 2 - Math.ceil(overscan / 3);
      }
      const viewportHeight = rowVirtualizerRef.current?.scrollRect?.height ?? 0;
      const visibleCount =
        viewportHeight > 0 ? Math.ceil(viewportHeight / rowSize) + 1 : endIndex - startIndex + 1;
      const total = Math.min(count, visibleCount + overscan * 2);
      return getRowWindowIndexes({
        pinned: getPinnedRowIndex(),
        start: Math.max(0, Math.min(startIndex - before, count - total)),
        total,
      });
    },
    [getPinnedRowIndex, rowSize, rowVirtualizerRef],
  );

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual has no React Compiler safe API; remove once @tanstack/react-virtual ships one.
  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    estimateSize: () => rowSize,
    getScrollElement: () => dataGridRef.current,
    overscan: ROW_OVERSCAN,
    rangeExtractor,
    scrollPaddingEnd: insets.start + insets.end + VIEWPORT_OFFSET,
    scrollPaddingStart: VIEWPORT_OFFSET,
  });

  // Rows aren't measured in the DOM: they are `rowSize` tall, so a new size re-measures them all.
  const measuredRowSizeRef = React.useRef(rowSize);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- TanStack Virtual's row virtualizer, an object of its own: the grid's handlers reach this render's through the ref, and a new row size measures its rows again before paint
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
  table: GridTable<TData>;
}

/** Virtualizes the unpinned columns; the focused column (the edited one too) stays mounted. */
const useColumnWindow = <TData extends RowData>({
  columnVirtualizerRef,
  dataGridRef,
  enabled,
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
      const columnId = table.getFocusedCell()?.column.id;
      const index = columnId
        ? centerColumnsRef.current.findIndex((column) => column.id === columnId)
        : -1;
      return index === -1 || indexes.includes(index)
        ? indexes
        : [...indexes, index].toSorted((a, b) => a - b);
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
    overscan: COLUMN_OVERSCAN,
    paddingStart: startWidth,
    rangeExtractor,
    scrollPaddingEnd: endWidth + VIEWPORT_OFFSET,
    scrollPaddingStart: startWidth + VIEWPORT_OFFSET,
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the ref through which the grid's handlers reach TanStack Virtual's column virtualizer: a render may not write a ref, so it takes this render's at commit
  React.useLayoutEffect(() => {
    columnVirtualizerRef.current = columnVirtualizer;
  });

  const items = columnVirtualizer.getVirtualItems();
  const nextWindow: ColumnWindow | null =
    enabled && (centerColumns.length === 0 || items.length > 0)
      ? {
          centerCount: centerColumns.length,
          centerEnd: startWidth + centerWidth,
          centerStart: startWidth,
          items,
          startCount: startColumns.length,
        }
      : null;
  const columnWindow = useKeyed(nextWindow ? getColumnWindowKey(nextWindow) : "", () => nextWindow);

  return { columnVirtualizer, columnWindow };
};

/** Loads the next page through the end-of-rows latch (`endReached`) as the viewport moves. */
const useEndReached = <TData extends RowData>(
  status: GridRowsStatus,
  lastRenderedIndex: number,
  rows: GridRows<TData>,
) => {
  const latchRef = React.useRef<EndLatch>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the read of the next page (`status.more.load`), started once the rendered rows near the end; after every render, since the latch makes a repeat free and callers may rebuild `status` each time
  React.useEffect(() => {
    const next = endReached(status, latchRef.current, { lastRenderedIndex, rows });
    latchRef.current = next.latch;
    next.load?.();
  });
};

type GridTail = { kind: "none" } | { kind: "loading" } | { kind: "failed"; read: ReadFailure };

/** What the body shows for a status. */
type GridBody =
  | { kind: "skeleton" }
  | { kind: "failed"; read: ReadFailure }
  /** The rows (or the empty state) of the previous query, dimmed. */
  | { kind: "previous" }
  | { kind: "empty" }
  | { kind: "rows"; tail: GridTail };

const NO_TAIL: GridTail = { kind: "none" };

const bodyOf = (status: GridRowsStatus, rowCount: number): GridBody => {
  switch (status.kind) {
    case "loading": {
      return { kind: "skeleton" };
    }
    case "failed": {
      return { kind: "failed", read: status.read };
    }
    case "replacing": {
      return { kind: "previous" };
    }
    case "ready": {
      const { more } = status;
      switch (more.kind) {
        case "none": {
          return rowCount === 0 ? { kind: "empty" } : { kind: "rows", tail: NO_TAIL };
        }
        case "available": {
          return { kind: "rows", tail: NO_TAIL };
        }
        case "loading": {
          return { kind: "rows", tail: { kind: "loading" } };
        }
        case "failed": {
          return { kind: "rows", tail: { kind: "failed", read: more.read } };
        }
        default: {
          return more satisfies never;
        }
      }
    }
    default: {
      return status satisfies never;
    }
  }
};

const getIsBusy = (body: GridBody): boolean =>
  body.kind === "skeleton" ||
  body.kind === "previous" ||
  (body.kind === "rows" && body.tail.kind === "loading");

/** Try again, where another try may answer differently. */
const RetryButton = ({ read }: { read: ReadFailure }) =>
  read.kind === "failed" ? (
    <Button variant="outline" size="xs" onClick={() => read.retry()}>
      Try again
    </Button>
  ) : null;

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

/** The row under the last loaded one: the next page loading, or why it didn't. */
const TailRow = ({ rowSize, tail, top }: { rowSize: number; tail: GridTail; top: number }) => {
  const className = "absolute inset-s-0 flex items-center gap-2 px-3 text-sm text-muted-foreground";
  switch (tail.kind) {
    case "none": {
      return null;
    }
    case "loading": {
      return (
        <div
          role="status"
          data-slot="data-grid-loading-more"
          className={className}
          style={{ height: rowSize, top }}
        >
          <Spinner className="size-3.5" />
          Loading more…
        </div>
      );
    }
    case "failed": {
      return (
        <div
          role="alert"
          data-slot="data-grid-more-failed"
          className={className}
          style={{ height: rowSize, top }}
        >
          <span className="truncate">
            Couldn&apos;t load more rows: {tail.read.failure.message}
          </span>
          <RetryButton read={tail.read} />
        </div>
      );
    }
    default: {
      return tail satisfies never;
    }
  }
};

interface AddRowFooterProps {
  footerRef: React.RefObject<HTMLDivElement | null>;
  onAdd: () => void;
  rowAdd: RowAdd;
  rowIndex: number;
  width: number;
}

const getAddingLabel = (count: number) =>
  count > 1 ? `Adding ${pluralize(count, "row")}…` : "Adding row…";

/** Stays focusable while adding: the grid's one row add refuses presses meanwhile. */
const AddRowFooter = ({ footerRef, onAdd, rowAdd, rowIndex, width }: AddRowFooterProps) => {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) {
        onAdd();
      }
    }
  };
  const isAdding = rowAdd.kind === "adding";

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
          aria-busy={isAdding || undefined}
          aria-disabled={isAdding || undefined}
          onClick={onAdd}
          onKeyDown={onKeyDown}
        >
          <div className="sticky inset-s-0 flex items-center gap-2 px-3 text-muted-foreground">
            {isAdding ? <Spinner className="size-3.5" /> : <PlusIcon className="size-3.5" />}
            <span className="text-sm">
              {rowAdd.kind === "adding" ? getAddingLabel(rowAdd.count) : "Add row"}
            </span>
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
  virtualRows: GridVirtualItems;
}

const VirtualRows = <TData extends RowData>({
  columnWindow,
  isScrolling,
  leafColumns,
  rows,
  virtualRows,
}: VirtualRowsProps<TData>) => {
  const keys = getRowKeys(virtualRows);
  return virtualRows.map((virtualItem, position) => {
    const row = rows[virtualItem.index];
    return row ? (
      <DataGridRow
        key={keys[position]}
        row={row}
        leafColumns={leafColumns}
        virtualItem={virtualItem}
        columnWindow={columnWindow}
        isScrolling={isScrolling}
      />
    ) : null;
  });
};

interface DataGridBodyProps<TData extends RowData> extends VirtualRowsProps<TData> {
  body: GridBody;
  bodyProps: React.ComponentProps<"div">;
  rowContext: React.ComponentProps<typeof DataGridRowContext>["value"];
  rowSize: number;
  rowsHeight: number;
  totalWidth: number;
}

const getExtraRowCount = (body: GridBody): number => {
  if (body.kind === "skeleton") {
    return SKELETON_ROW_COUNT;
  }
  return body.kind === "rows" && body.tail.kind !== "none" ? 1 : 0;
};

/** Dims the previous query's answer, after a beat, so a fast answer doesn't flicker. */
const getPreviousClassName = (body: GridBody) =>
  cn("transition-opacity", body.kind === "previous" && "opacity-60 delay-150");

const DataGridBody = <TData extends RowData>({
  body,
  bodyProps,
  rowContext,
  rowSize,
  rowsHeight,
  totalWidth,
  ...rowsProps
}: DataGridBodyProps<TData>) => (
  <div
    role="rowgroup"
    data-slot="data-grid-body"
    {...bodyProps}
    className={cn("relative grid", getPreviousClassName(body))}
    style={{ ...bodyProps.style, height: `${rowsHeight + rowSize * getExtraRowCount(body)}px` }}
  >
    <DataGridRowContext value={rowContext}>
      <VirtualRows {...rowsProps} />
    </DataGridRowContext>
    {body.kind === "skeleton" ? <SkeletonRows rowSize={rowSize} width={totalWidth} /> : null}
    {body.kind === "rows" ? <TailRow rowSize={rowSize} tail={body.tail} top={rowsHeight} /> : null}
  </div>
);

const SLOT_CLASS_NAME =
  "sticky inset-s-0 flex min-h-32 w-full items-center justify-center p-6 text-sm text-muted-foreground";

/** Under the body: why the first page failed, or the empty state. */
const BodySlot = ({
  body,
  emptyState,
  rowCount,
}: {
  body: GridBody;
  emptyState: React.ReactNode;
  rowCount: number;
}) => {
  if (body.kind === "failed") {
    return (
      <div role="alert" data-slot="data-grid-failed" className={cn(SLOT_CLASS_NAME, "gap-2")}>
        <span className="text-destructive">{body.read.failure.message}</span>
        <RetryButton read={body.read} />
      </div>
    );
  }
  const isEmpty = body.kind === "empty" || (body.kind === "previous" && rowCount === 0);
  return isEmpty && emptyState !== undefined ? (
    <div data-slot="data-grid-empty" className={cn(SLOT_CLASS_NAME, getPreviousClassName(body))}>
      {emptyState}
    </div>
  ) : null;
};

const DataGridViewport = <TData extends RowData>({
  adjustLayout,
  columnVirtualizerRef,
  completePendingFocus,
  dataGridBodyProps,
  dataGridRef,
  emptyState,
  footerRef,
  headerRef,
  height = 600,
  renderColumnMenuItems,
  rowVirtualizerRef,
  status,
  table,
}: DataGridProps<TData>) => {
  const { rows } = table.getRowModel();
  const rowSize = table.getRowSize();
  const leafColumns = table.getAllLeafColumns();
  const headerGroups = table.getHeaderGroups();
  const rowAdd = table.getRowAddStatus();
  const hasFooter = rowAdd.kind !== "unavailable";
  const insets = useViewportInsets(dataGridRef, headerRef, footerRef, hasFooter);
  const onAdd = () => {
    void table.addRow();
  };
  const getPinnedRowIndex = React.useCallback(() => {
    const rowId = table.getEditSession()?.cell.rowId;
    return rowId === undefined ? -1 : getRowIndexById(table, rowId);
  }, [table]);
  const rowVirtualizer = useRowVirtualizer({
    dataGridRef,
    getPinnedRowIndex,
    insets,
    rowCount: rows.length,
    rowSize,
    rowVirtualizerRef,
  });
  const { columnVirtualizer, columnWindow } = useColumnWindow({
    columnVirtualizerRef,
    dataGridRef,
    enabled: headerGroups.length === 1,
    table,
  });
  const isScrolling = rowVirtualizer.isScrolling || columnVirtualizer.isScrolling;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the DOM's focus: rows and columns mount here as the virtualizers move, so a cell focus waited for may be in now
  useIsoLayoutEffect(() => completePendingFocus());
  const deferredIsScrolling = React.useDeferredValue(isScrolling);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const apartIndex = getRowApartIndex(virtualRows);
  useEndReached(
    status,
    virtualRows.findLast((item) => item.index !== apartIndex)?.index ?? -1,
    rows,
  );

  // Keyed by content so the row context (and every memoized row) only changes when it must.
  const readOnlyColumns = leafColumns.flatMap((column) => (column.getCanEdit() ? [] : [column.id]));
  const readOnlyColumnIds = useKeyed(
    readOnlyColumns.join("\u0000"),
    () => new Set(readOnlyColumns),
  );
  const displayColumns = getDisplayColumns(table);
  const columnLayouts = useKeyed(getColumnLayoutKey(displayColumns), () =>
    getBodyColumnLayouts(displayColumns),
  );
  const rowContext = React.useMemo(
    () => ({ adjustLayout, columnLayouts, readOnlyColumnIds }),
    [adjustLayout, columnLayouts, readOnlyColumnIds],
  );

  const totalWidth = table.getTotalSize();
  const body = bodyOf(status, rows.length);

  return (
    <div
      role="grid"
      aria-label="Data grid"
      aria-rowcount={rows.length + 1 + (hasFooter ? 1 : 0)}
      aria-colcount={table.getVisibleLeafColumns().length}
      aria-busy={getIsBusy(body) || undefined}
      aria-multiselectable="true"
      data-slot="data-grid"
      tabIndex={0}
      ref={dataGridRef}
      className="relative isolate grid overflow-auto rounded-md border select-none focus:outline-none"
      style={{ maxHeight: `${height}px` }}
      onContextMenu={preventDefault}
    >
      <DataGridHeader
        table={table}
        headerRef={headerRef}
        headerGroups={headerGroups}
        columnWindow={columnWindow}
        renderColumnMenuItems={renderColumnMenuItems}
      />
      <DataGridBody
        body={body}
        bodyProps={dataGridBodyProps}
        columnWindow={columnWindow}
        isScrolling={isScrolling || deferredIsScrolling}
        leafColumns={leafColumns}
        rowContext={rowContext}
        rows={rows}
        rowSize={rowSize}
        rowsHeight={rowVirtualizer.getTotalSize()}
        totalWidth={totalWidth}
        virtualRows={virtualRows}
      />
      <BodySlot body={body} emptyState={emptyState} rowCount={rows.length} />
      {rowAdd.kind === "unavailable" ? null : (
        <AddRowFooter
          footerRef={footerRef}
          onAdd={onAdd}
          rowAdd={rowAdd}
          rowIndex={rows.length + 2}
          width={totalWidth}
        />
      )}
    </div>
  );
};

/**
 * The data grid. Spread `useDataGrid()`'s result into it; the rows' load `status` and layout props
 * (height, the empty state, column menu items) are passed alongside. It is left to right
 * only: the keyboard, pointer and scroll math assume it, so the wrapper pins `dir="ltr"` and the
 * pinned columns' logical insets can't flip under a right-to-left page.
 */
export const DataGrid = <TData extends RowData>(props: DataGridProps<TData>) => (
  <div data-slot="data-grid-wrapper" dir="ltr" className="relative flex w-full flex-col">
    <DataGridContextMenu table={props.table} dataGridRef={props.dataGridRef} />
    <DataGridPasteDialog table={props.table} />
    <DataGridViewport {...props} />
  </div>
);
