/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
import type { RowHeight } from "@repo/contract/crm/view-schema";
import type { Cell, RowData } from "@tanstack/react-table";
import { CheckIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "cn";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { CellOpts, CellValue } from "../../lib/data-grid-types";
import {
  formatDateForDisplay,
  formatNumberCellValue,
  getBooleanCellValue,
  getNumberCellValue,
  getOptionCellValue,
  getOptionsCellValue,
  getTextCellValue,
  getUrlHref,
} from "../../lib/data-grid-values";
import { getCellHighlightClassName } from "./data-grid-cell-wrapper";
import { OptionBadge, SelectOptionBadgeList } from "./select-option-badge";

const LINE_CLAMP_CLASS_NAMES: Record<RowHeight, string> = {
  "extra-tall": "line-clamp-4",
  medium: "line-clamp-2",
  short: "line-clamp-1",
  tall: "line-clamp-3",
};

interface PreviewContent {
  className?: string;
  content: React.ReactNode;
}

interface PreviewParams {
  cellOpts: CellOpts | undefined;
  rowHeight: RowHeight;
  value: CellValue;
  width: number;
}

const getPreviewContent = (params: PreviewParams): PreviewContent => {
  const { cellOpts, rowHeight, value, width } = params;
  const lineClamp = LINE_CLAMP_CLASS_NAMES[rowHeight];

  switch (cellOpts?.variant) {
    case "checkbox": {
      const isChecked = getBooleanCellValue(value);
      return {
        className: "flex justify-center pt-2.5",
        content: (
          <span
            data-checked={isChecked ? "" : undefined}
            className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:bg-input/30 dark:data-checked:bg-primary [&>svg]:size-3.5"
          >
            {isChecked ? <CheckIcon /> : null}
          </span>
        ),
      };
    }
    case "select": {
      const selected = getOptionCellValue(value);
      return {
        content:
          selected === null ? null : (
            <OptionBadge
              option={cellOpts.options.find((option) => option.value === selected)}
              value={selected}
              className={lineClamp}
            />
          ),
      };
    }
    case "multi-select": {
      return {
        content: (
          <SelectOptionBadgeList
            options={cellOpts.options}
            rowHeight={rowHeight}
            values={getOptionsCellValue(value)}
            width={width}
          />
        ),
      };
    }
    case "date": {
      return {
        className: lineClamp,
        content: formatDateForDisplay(value, { withTime: cellOpts.withTime }),
      };
    }
    case "url": {
      const url = getTextCellValue(value);
      return {
        content: url ? (
          <div className={cn("size-full overflow-hidden", lineClamp)}>
            <span
              data-invalid={getUrlHref(url) ? undefined : ""}
              className="truncate text-primary underline decoration-primary/30 underline-offset-2 data-invalid:text-destructive data-invalid:decoration-destructive/50"
            >
              {url}
            </span>
          </div>
        ) : null,
      };
    }
    case "number": {
      return {
        className: cn("tabular-nums", lineClamp),
        content: formatNumberCellValue(getNumberCellValue(value), cellOpts.formatOptions),
      };
    }
    default: {
      return { content: <div className={lineClamp}>{getTextCellValue(value)}</div> };
    }
  }
};

interface DataGridCellPreviewProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  columnIndex: number;
  isActiveSearchMatch: boolean;
  isSearchMatch: boolean;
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
  isActiveSearchMatch,
  isSearchMatch,
  isSelected,
  rowHeight,
  width,
}: DataGridCellPreviewProps<TData>) => {
  const { className, content } = getPreviewContent({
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
        className,
        getCellHighlightClassName({ isActiveSearchMatch, isSearchMatch, isSelected }),
      )}
    >
      {content}
    </div>
  );
};
