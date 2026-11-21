"use client";

import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { RowHeight } from "@repo/contract/view/view-schema";
import type * as React from "react";

import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "cn";

import { getBadgeOverflow } from "../../lib/badge-overflow";
import { ROW_HEIGHTS } from "../../lib/data-grid-layout";
import type { CellSelectOption } from "../../lib/data-grid-types";
import { getOptionIndex } from "../../lib/data-grid-values";

const OPTION_COLOR_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-300",
  blue: "border-transparent bg-blue-500/15 text-blue-800 dark:text-blue-300",
  gray: "border-transparent bg-secondary text-secondary-foreground",
  green: "border-transparent bg-green-500/15 text-green-800 dark:text-green-300",
  indigo: "border-transparent bg-indigo-500/15 text-indigo-800 dark:text-indigo-300",
  orange: "border-transparent bg-orange-500/15 text-orange-800 dark:text-orange-300",
  pink: "border-transparent bg-pink-500/15 text-pink-800 dark:text-pink-300",
  purple: "border-transparent bg-purple-500/15 text-purple-800 dark:text-purple-300",
  red: "border-transparent bg-red-500/15 text-red-800 dark:text-red-300",
  teal: "border-transparent bg-teal-500/15 text-teal-800 dark:text-teal-300",
};

interface SelectOptionBadgeProps extends React.ComponentProps<"span"> {
  color?: SelectOptionColor;
}

/** A select/multi-select value chip in its option color. */
export const SelectOptionBadge = ({ className, color, ...props }: SelectOptionBadgeProps) => (
  <span
    data-slot="select-option-badge"
    className={cn(
      badgeVariants({ variant: "secondary" }),
      "h-auto max-w-full px-1.5 py-px",
      OPTION_COLOR_CLASS_NAMES[color ?? "gray"],
      className,
    )}
    {...props}
  />
);

interface OptionBadgeProps extends Omit<SelectOptionBadgeProps, "children" | "color"> {
  option: CellSelectOption | undefined;
  value: string;
}

/** A select cell's value: its option's chip, or the raw value when no option matches. */
export const OptionBadge = ({ option, value, ...props }: OptionBadgeProps) => (
  <SelectOptionBadge color={option?.color} {...props}>
    {option?.label ?? value}
  </SelectOptionBadge>
);

interface SelectOptionBadgeListProps {
  options: CellSelectOption[];
  rowHeight: RowHeight;
  values: string[];
  /** The cell's width; the chips that don't fit its lines collapse into a "+N" chip. */
  width: number;
}

/** A multi-select cell's value: as many chips as fit the cell, then "+N" for the rest. */
export const SelectOptionBadgeList = ({
  options,
  rowHeight,
  values,
  width,
}: SelectOptionBadgeListProps) => {
  const optionByValue = getOptionIndex(options);
  const labels = values.map((value) => optionByValue.get(value)?.label ?? value);

  const { hiddenCount, visibleLabels } = getBadgeOverflow({
    containerWidth: width,
    labels,
    lineCount: ROW_HEIGHTS[rowHeight].lineCount,
  });

  if (values.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1 overflow-hidden">
      {visibleLabels.map((label, index) => (
        <SelectOptionBadge
          key={values[index]}
          color={optionByValue.get(values[index] ?? "")?.color}
        >
          {label}
        </SelectOptionBadge>
      ))}
      {hiddenCount > 0 && (
        <SelectOptionBadge className="text-muted-foreground">+{hiddenCount}</SelectOptionBadge>
      )}
    </div>
  );
};
