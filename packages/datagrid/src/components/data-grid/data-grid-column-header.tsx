"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- the column resizer is a splitter (role="separator" with a value), not a thematic break (<hr>) */

import { Subscribe } from "@tanstack/react-table";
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

const VARIANT_ICONS: Record<CellVariant, { icon: SvgIcon; label: string }> = {
  checkbox: { icon: CheckSquareIcon, label: "Checkbox" },
  date: { icon: CalendarIcon, label: "Date" },
  "long-text": { icon: TextInitialIcon, label: "Long text" },
  "multi-select": { icon: ListChecksIcon, label: "Multi-select" },
  number: { icon: HashIcon, label: "Number" },
  select: { icon: ListIcon, label: "Select" },
  "short-text": { icon: BaselineIcon, label: "Text" },
  url: { icon: LinkIcon, label: "URL" },
};

const getColumnIcon = <TData extends RowData>(column: Column<DataGridFeatures, TData>) => {
  const { meta } = column.columnDef;
  if (meta?.icon) {
    return meta.icon;
  }
  return meta?.cell ? VARIANT_ICONS[meta.cell.variant].icon : undefined;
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

interface DataGridColumnHeaderProps<TData extends RowData> {
  className?: string;
  header: Header<DataGridFeatures, TData>;
  renderMenuItems?: ColumnMenuItemsRenderer<TData>;
  table: Table<DataGridFeatures, TData>;
}

const DataGridColumnHeaderMenu = <TData extends RowData>({
  className,
  header,
  isAnyColumnResizing,
  renderMenuItems,
  table,
}: DataGridColumnHeaderProps<TData> & { isAnyColumnResizing: boolean }) => {
  const { column } = header;
  const label = getColumnLabel(column);
  const icon = getColumnIcon(column);
  const sorted = column.getIsSorted();
  const pinned = column.getIsPinned();
  const extraItems = renderMenuItems?.(column);

  const setSort = React.useCallback(
    (direction: "asc" | "desc") => {
      table.setSorting((previous) => {
        const sort = { desc: direction === "desc", id: column.id };
        const index = previous.findIndex((item) => item.id === column.id);
        return index === -1
          ? [...previous, sort]
          : previous.map((item, itemIndex) => (itemIndex === index ? sort : item));
      });
    },
    [column.id, table],
  );

  const removeSort = React.useCallback(() => {
    table.setSorting((previous) => previous.filter((item) => item.id !== column.id));
  }, [column.id, table]);

  // "Left" is the start in LTR and the end in RTL. Pinned columns stay put (unpin to move them).
  const leftStep = table.options.columnResizeDirection === "rtl" ? 1 : -1;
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
          {column.getCanSort() && (
            <>
              <DropdownMenuCheckboxItem checked={sorted === "asc"} onClick={() => setSort("asc")}>
                <ChevronUpIcon className="text-muted-foreground" />
                Sort ascending
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={sorted === "desc"} onClick={() => setSort("desc")}>
                <ChevronDownIcon className="text-muted-foreground" />
                Sort descending
              </DropdownMenuCheckboxItem>
              {sorted && (
                <DropdownMenuItem onClick={removeSort}>
                  <XIcon className="text-muted-foreground" />
                  Remove sort
                </DropdownMenuItem>
              )}
            </>
          )}
          {column.getCanPin() && (
            <>
              {column.getCanSort() && <DropdownMenuSeparator />}
              <DropdownMenuItem onClick={() => column.pin(pinned === "start" ? false : "start")}>
                {pinned === "start" ? <PinOffIcon /> : <PinIcon />}
                {pinned === "start" ? "Unpin from left" : "Pin to left"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => column.pin(pinned === "end" ? false : "end")}>
                {pinned === "end" ? <PinOffIcon /> : <PinIcon />}
                {pinned === "end" ? "Unpin from right" : "Pin to right"}
              </DropdownMenuItem>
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

/**
 * A data column's header: label + type icon, a menu (sort, pin, move, hide, app items) and a
 * resizer.
 */
export const DataGridColumnHeader = <TData extends RowData>(
  props: DataGridColumnHeaderProps<TData>,
) => (
  <Subscribe
    source={props.table.atoms.columnResizing}
    selector={(columnResizing) => Boolean(columnResizing.isResizingColumn)}
  >
    {(isAnyColumnResizing) => (
      <DataGridColumnHeaderMenu {...props} isAnyColumnResizing={isAnyColumnResizing} />
    )}
  </Subscribe>
);
