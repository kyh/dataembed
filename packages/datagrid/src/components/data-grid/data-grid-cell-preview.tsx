/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
import type { Cell, RowData } from "@tanstack/react-table";
import { CheckIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "cn";

import { getBadgeOverflow } from "../../hooks/use-badge-overflow";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import { getLineCount } from "../../lib/data-grid-layout";
import type { CellOpts, CellValue, RowHeightValue } from "../../lib/data-grid-types";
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
import { getSelectOptionBadgeClassName } from "./select-option-badge";

const BADGE_LIST_CLASS_NAME = "flex flex-wrap content-start items-center gap-1 overflow-hidden";

const LINE_CLAMP_CLASS_NAMES: Record<RowHeightValue, string> = {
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
  rowHeight: RowHeightValue;
  value: CellValue;
  width: number;
}

const getMultiSelectPreview = ({ cellOpts, rowHeight, value, width }: PreviewParams) => {
  const values = getOptionsCellValue(value);
  if (values.length === 0 || cellOpts?.variant !== "multi-select") {
    return { content: null };
  }
  const options = new Map(cellOpts.options.map((option) => [option.value, option]));
  const { hiddenCount, visibleLabels } = getBadgeOverflow({
    containerWidth: width,
    labels: values.map((item) => options.get(item)?.label ?? item),
    lineCount: getLineCount(rowHeight),
  });
  return {
    className: BADGE_LIST_CLASS_NAME,
    content: (
      <>
        {visibleLabels.map((label, index) => (
          <span
            key={values[index]}
            className={getSelectOptionBadgeClassName(options.get(values[index] ?? "")?.color)}
          >
            {label}
          </span>
        ))}
        {hiddenCount > 0 && (
          <span className={getSelectOptionBadgeClassName(undefined, "text-muted-foreground")}>
            +{hiddenCount}
          </span>
        )}
      </>
    ),
  };
};

const getSelectPreview = ({ cellOpts, rowHeight, value }: PreviewParams): PreviewContent => {
  const selected = getOptionCellValue(value);
  if (selected === null || cellOpts?.variant !== "select") {
    return { content: null };
  }
  const option = cellOpts.options.find((item) => item.value === selected);
  return {
    content: (
      <span
        className={getSelectOptionBadgeClassName(
          option?.color,
          cn("whitespace-pre-wrap", LINE_CLAMP_CLASS_NAMES[rowHeight]),
        )}
      >
        {option?.label ?? selected}
      </span>
    ),
  };
};

const getPreviewContent = (params: PreviewParams): PreviewContent => {
  const { cellOpts, rowHeight, value } = params;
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
      return getSelectPreview(params);
    }
    case "multi-select": {
      return getMultiSelectPreview(params);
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
  rowHeight: RowHeightValue;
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
      className={cn("size-full cursor-default px-2 py-1.5 text-start text-sm", className, {
        "bg-orange-200 dark:bg-orange-900/50": isActiveSearchMatch,
        "bg-primary/10": isSelected,
        "bg-yellow-100 dark:bg-yellow-900/30": isSearchMatch && !isActiveSearchMatch,
      })}
    >
      {content}
    </div>
  );
};
