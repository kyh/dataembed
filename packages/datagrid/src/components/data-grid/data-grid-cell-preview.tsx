/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
import { webLink } from "@repo/contract/crm/value-text";
import type { RowHeight } from "@repo/contract/crm/view-schema";
import type { Cell, RowData } from "@tanstack/react-table";
import { CheckIcon } from "lucide-react";

import { cn } from "cn";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import { CELL_CONTENT_CLAMP } from "../../lib/data-grid-layout";
import type { CellOpts, CellValue } from "../../lib/data-grid-types";
import {
  formatDateForDisplay,
  formatNumberCellValue,
  getBooleanCellValue,
  getNumberCellValue,
  getOptionCellValue,
  getOptionIndex,
  getOptionsCellValue,
  getTextCellValue,
} from "../../lib/data-grid-values";
import { OptionBadge, SelectOptionBadgeList } from "./select-option-badge";

interface PreviewParams {
  cellOpts: CellOpts | undefined;
  rowHeight: RowHeight;
  value: CellValue;
  width: number;
}

/** The core cell's read-only DOM, with the same `data-grid-cell-content` the wrapper clamps. */
const getPreviewContent = ({ cellOpts, rowHeight, value, width }: PreviewParams) => {
  switch (cellOpts?.variant) {
    case "checkbox": {
      const isChecked = getBooleanCellValue(value);
      return (
        <span
          data-checked={isChecked ? "" : undefined}
          className="mx-auto mt-1 flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:bg-input/30 dark:data-checked:bg-primary [&>svg]:size-3.5"
        >
          {isChecked ? <CheckIcon /> : null}
        </span>
      );
    }
    case "select": {
      const selected = getOptionCellValue(value);
      return selected === null ? null : (
        <OptionBadge
          data-slot="data-grid-cell-content"
          option={getOptionIndex(cellOpts.options).get(selected)}
          value={selected}
        />
      );
    }
    case "multi-select": {
      return (
        <SelectOptionBadgeList
          options={cellOpts.options}
          rowHeight={rowHeight}
          values={getOptionsCellValue(value)}
          width={width}
        />
      );
    }
    case "date": {
      return (
        <span data-slot="data-grid-cell-content">
          {formatDateForDisplay(value, { withTime: cellOpts.withTime })}
        </span>
      );
    }
    case "url": {
      const url = getTextCellValue(value);
      const link = webLink(url);
      return link ? (
        <div data-slot="data-grid-cell-content" className="size-full overflow-hidden">
          <span
            data-invalid={link.kind === "blocked" ? "" : undefined}
            className="truncate text-primary underline decoration-primary/30 underline-offset-2 data-invalid:text-destructive data-invalid:decoration-destructive/50"
          >
            {url}
          </span>
        </div>
      ) : (
        <span data-slot="data-grid-cell-content">{url}</span>
      );
    }
    case "number": {
      return (
        <span data-slot="data-grid-cell-content" className="tabular-nums">
          {formatNumberCellValue(getNumberCellValue(value), cellOpts.formatOptions)}
        </span>
      );
    }
    case "long-text":
    case "short-text":
    case undefined: {
      return <div data-slot="data-grid-cell-content">{getTextCellValue(value)}</div>;
    }
    default: {
      return cellOpts satisfies never;
    }
  }
};

interface DataGridCellPreviewProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  columnIndex: number;
  isSelected: boolean;
  rowHeight: RowHeight;
  width: number;
}

/**
 * A cheap read-only rendering of a core cell, used while the grid scrolls so fast scrolling
 * doesn't mount every editor. Custom cells always render for real.
 */
export const DataGridCellPreview = <TData extends RowData>({
  cell,
  columnIndex,
  isSelected,
  rowHeight,
  width,
}: DataGridCellPreviewProps<TData>) => {
  const content = getPreviewContent({
    cellOpts: cell.column.columnDef.meta?.cell,
    rowHeight,
    value: cell.getValue<CellValue>(),
    width,
  });

  return (
    <div
      role="gridcell"
      aria-colindex={columnIndex + 1}
      aria-selected={isSelected}
      data-slot="data-grid-cell-preview"
      className={cn(
        "size-full cursor-default px-2 py-1.5 text-start text-sm",
        CELL_CONTENT_CLAMP[rowHeight],
        { "bg-primary/10": isSelected },
      )}
    >
      {content}
    </div>
  );
};
