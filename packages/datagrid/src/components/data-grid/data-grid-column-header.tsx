"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- the column resizer is a splitter (role="separator" with a value), not a thematic break (<hr>) */

import type { Column, Header, RowData, Table } from "@tanstack/react-table";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BaselineIcon,
  CalendarIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeOffIcon,
  HashIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  PinIcon,
  PinOffIcon,
  TextInitialIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { MAX_SORTS } from "@repo/contract/crm/filter-schema";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { cn } from "cn";

import { getBadgeListWidth } from "../../hooks/use-badge-overflow";
import { getColumnLabel, getColumnMoveTarget, moveColumnBy } from "../../lib/data-grid-columns";
import { getColumnFitSize, getIsEventOnScrollbar } from "../../lib/data-grid-dom";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { CellVariant, SvgIcon } from "../../lib/data-grid-types";
import { getOptionsCellValue } from "../../lib/data-grid-values";

/** Extra column-menu items (e.g. "Edit field", plugin actions), rendered below the built-ins. */
export type ColumnMenuItemsRenderer<TData extends RowData> = (
  column: Column<DataGridFeatures, TData>,
) => React.ReactNode;

const VARIANT_ICONS: Record<CellVariant, SvgIcon> = {
  checkbox: CheckSquareIcon,
  date: CalendarIcon,
  "long-text": TextInitialIcon,
  "multi-select": ListChecksIcon,
  number: HashIcon,
  select: ListIcon,
  "short-text": BaselineIcon,
  url: LinkIcon,
};

const getColumnIcon = <TData extends RowData>(column: Column<DataGridFeatures, TData>) => {
  const { meta } = column.columnDef;
  if (meta?.icon) {
    return meta.icon;
  }
  return meta?.cell ? VARIANT_ICONS[meta.cell.variant] : undefined;
};

/** Widest multi-select badge list among loaded rows (badges are laid out by the grid). */
const getBadgeContentSize = <TData extends RowData>(
  column: Column<DataGridFeatures, TData>,
  table: Table<DataGridFeatures, TData>,
): number => {
  const cellOpts = column.columnDef.meta?.cell;
  if (cellOpts?.variant !== "multi-select") {
    return 0;
  }
  const labels = new Map(cellOpts.options.map((option) => [option.value, option.label]));
  let size = 0;
  for (const row of table.getRowModel().rows) {
    const values = getOptionsCellValue(row.getValue(column.id));
    size = Math.max(size, getBadgeListWidth(values.map((value) => labels.get(value) ?? value)));
  }
  return size;
};

/** Base UI opens the menu on mousedown; a press on the grid's scrollbar shouldn't. */
const onTriggerMouseDown = (
  event: Parameters<
    NonNullable<React.ComponentProps<typeof DropdownMenuTrigger>["onMouseDown"]>
  >[0],
) => {
  if (getIsEventOnScrollbar(event)) {
    event.preventBaseUIHandler();
  }
};

interface DataGridColumnResizerProps<TData extends RowData> {
  header: Header<DataGridFeatures, TData>;
  label: string;
  table: Table<DataGridFeatures, TData>;
}

const DataGridColumnResizer = <TData extends RowData>({
  header,
  label,
  table,
}: DataGridColumnResizerProps<TData>) => {
  const { column } = header;
  const defaultColumnDef = table.getDefaultColumnDef();
  const minSize = column.columnDef.minSize ?? defaultColumnDef.minSize ?? 0;
  const maxSize = column.columnDef.maxSize ?? defaultColumnDef.maxSize ?? Number.POSITIVE_INFINITY;

  // Double-click fits the column to its widest loaded cell.
  const onDoubleClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const gridElement = event.currentTarget.closest<HTMLElement>('[role="grid"]');
      const fitSize = gridElement
        ? getColumnFitSize({
            columnId: column.id,
            gridElement,
            maxSize,
            minSize,
            wrapperContentSize: getBadgeContentSize(column, table),
          })
        : null;
      if (fitSize === null) {
        column.resetSize();
        return;
      }
      table.setColumnSizing((previous) => ({ ...previous, [column.id]: fitSize }));
    },
    [column, maxSize, minSize, table],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      aria-valuenow={column.getSize()}
      aria-valuemin={minSize}
      aria-valuemax={Number.isFinite(maxSize) ? maxSize : undefined}
      tabIndex={-1}
      className={cn(
        "absolute -inset-e-px top-0 z-10 h-full w-0.5 cursor-ew-resize touch-none bg-border transition-opacity select-none after:absolute after:inset-y-0 after:inset-s-1/2 after:h-full after:w-4.5 after:-translate-x-1/2 after:content-[''] hover:bg-primary focus:bg-primary focus:outline-none",
        column.getIsResizing() ? "bg-primary" : "opacity-0 hover:opacity-100",
      )}
      onDoubleClick={onDoubleClick}
      onMouseDown={header.getResizeHandler()}
      onTouchStart={header.getResizeHandler()}
    />
  );
};

interface ColumnMenuItemsProps<TData extends RowData> {
  column: Column<DataGridFeatures, TData>;
}

/** Sort ascending / descending / remove, adding to the sort while the contract allows more keys. */
const ColumnSortItems = <TData extends RowData>({ column }: ColumnMenuItemsProps<TData>) => {
  const sorted = column.getIsSorted();
  const canSort = sorted !== false || column.table.atoms.sorting.get().length < MAX_SORTS;
  return (
    <>
      <DropdownMenuCheckboxItem
        checked={sorted === "asc"}
        disabled={!canSort}
        onClick={() => column.toggleSorting(false, true)}
      >
        <ChevronUpIcon className="text-muted-foreground" />
        Sort ascending
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={sorted === "desc"}
        disabled={!canSort}
        onClick={() => column.toggleSorting(true, true)}
      >
        <ChevronDownIcon className="text-muted-foreground" />
        Sort descending
      </DropdownMenuCheckboxItem>
      {sorted && (
        <DropdownMenuItem onClick={() => column.clearSorting()}>
          <XIcon className="text-muted-foreground" />
          Remove sort
        </DropdownMenuItem>
      )}
    </>
  );
};

interface ColumnPinItemProps<TData extends RowData> extends ColumnMenuItemsProps<TData> {
  /** The screen edge the item names. */
  edge: "left" | "right";
  /** The pinning region at that edge (`start` is the right edge in RTL). */
  side: "end" | "start";
}

const ColumnPinItem = <TData extends RowData>({
  column,
  edge,
  side,
}: ColumnPinItemProps<TData>) => {
  const isPinned = column.getIsPinned() === side;
  return (
    <DropdownMenuItem onClick={() => column.pin(isPinned ? false : side)}>
      {isPinned ? <PinOffIcon /> : <PinIcon />}
      {isPinned ? `Unpin from ${edge}` : `Pin to ${edge}`}
    </DropdownMenuItem>
  );
};

interface DataGridColumnHeaderProps<TData extends RowData> {
  className?: string;
  header: Header<DataGridFeatures, TData>;
  /** A column is being resized: the menu trigger ignores the pointer meanwhile. */
  isAnyColumnResizing: boolean;
  renderMenuItems?: ColumnMenuItemsRenderer<TData>;
  table: Table<DataGridFeatures, TData>;
}

/**
 * A data column's header: label + type icon, a menu (sort, pin, move, hide, app items) and a
 * resizer.
 */
export const DataGridColumnHeader = <TData extends RowData>({
  className,
  header,
  isAnyColumnResizing,
  renderMenuItems,
  table,
}: DataGridColumnHeaderProps<TData>) => {
  const { column } = header;
  const label = getColumnLabel(column);
  const icon = getColumnIcon(column);
  const pinned = column.getIsPinned();
  const extraItems = renderMenuItems?.(column);

  // "Left" is the start in LTR and the end in RTL. Pinned columns stay put (unpin to move them).
  const isRtl = table.options.dir === "rtl";
  const leftStep = isRtl ? 1 : -1;
  const canMoveLeft = !pinned && getColumnMoveTarget(table, column.id, leftStep) !== null;
  const canMoveRight = !pinned && getColumnMoveTarget(table, column.id, -leftStep) !== null;

  const onTriggerPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!getIsEventOnScrollbar(event) && event.button === 0) {
        table.selectColumnCells(column.id);
      }
    },
    [column.id, table],
  );

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          tabIndex={-1}
          className={cn(
            "flex size-full items-center justify-between gap-2 p-2 text-sm outline-none hover:bg-accent/40 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent/40 [&_svg]:size-4",
            isAnyColumnResizing && "pointer-events-none",
            className,
          )}
          onMouseDown={onTriggerMouseDown}
          onPointerDown={onTriggerPointerDown}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {icon
              ? React.createElement(icon, { className: "size-3.5 shrink-0 text-muted-foreground" })
              : null}
            <span className="truncate">{label}</span>
          </span>
          <ChevronDownIcon className="shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent data-grid-popover="" align="start" sideOffset={0} className="w-60">
          {column.getCanSort() && <ColumnSortItems column={column} />}
          {column.getCanPin() && (
            <>
              {column.getCanSort() && <DropdownMenuSeparator />}
              <ColumnPinItem column={column} edge="left" side={isRtl ? "end" : "start"} />
              <ColumnPinItem column={column} edge="right" side={isRtl ? "start" : "end"} />
            </>
          )}
          {column.getCanOrder() && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!canMoveLeft}
                onClick={() => moveColumnBy(table, column.id, leftStep)}
              >
                <ArrowLeftIcon className="text-muted-foreground" />
                Move left
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!canMoveRight}
                onClick={() => moveColumnBy(table, column.id, -leftStep)}
              >
                <ArrowRightIcon className="text-muted-foreground" />
                Move right
              </DropdownMenuItem>
            </>
          )}
          {column.getCanHide() && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => column.toggleVisibility(false)}>
                <EyeOffIcon className="text-muted-foreground" />
                Hide column
              </DropdownMenuItem>
            </>
          )}
          {extraItems ? (
            <>
              <DropdownMenuSeparator />
              {extraItems}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {column.getCanResize() && (
        <DataGridColumnResizer table={table} header={header} label={label} />
      )}
    </>
  );
};
