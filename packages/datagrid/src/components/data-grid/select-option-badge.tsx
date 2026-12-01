"use client";

import type { SelectOptionColor } from "@repo/contract/field/field-schema";
import type { RowHeight } from "@repo/contract/view/view-schema";
import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "cn";
import type * as React from "react";

import { getBadgeOverflow } from "../../lib/badge-overflow.ts";
import { ROW_HEIGHTS } from "../../lib/data-grid-layout.ts";
import type { CellSelectOption } from "../../lib/data-grid-types.ts";
import { getOptionIndex } from "../../lib/data-grid-values.ts";

const OPTION_DOT_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "bg-amber-500",
  blue: "bg-blue-500",
  gray: "bg-muted-foreground/60",
  green: "bg-green-500",
  indigo: "bg-indigo-500",
  orange: "bg-orange-500",
  pink: "bg-pink-500",
  purple: "bg-purple-500",
  red: "bg-red-500",
  teal: "bg-teal-500",
};

/** An option's color as a dot: in its chip, and as the swatch that picks it. */
export const SelectOptionDot = ({
  className,
  color,
}: {
  className?: string;
  color: SelectOptionColor;
}) => (
  <span
    aria-hidden="true"
    className={cn(
      "inline-block size-1.5 shrink-0 rounded-full align-middle",
      OPTION_DOT_CLASS_NAMES[color],
      className,
    )}
  />
);

const OPTION_TINT_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-400/15 dark:text-blue-200",
  gray: "bg-secondary text-foreground",
  green: "bg-green-100 text-green-800 dark:bg-green-400/15 dark:text-green-200",
  indigo: "bg-indigo-100 text-indigo-800 dark:bg-indigo-400/15 dark:text-indigo-200",
  orange: "bg-orange-100 text-orange-800 dark:bg-orange-400/15 dark:text-orange-200",
  pink: "bg-pink-100 text-pink-800 dark:bg-pink-400/15 dark:text-pink-200",
  purple: "bg-purple-100 text-purple-800 dark:bg-purple-400/15 dark:text-purple-200",
  red: "bg-red-100 text-red-800 dark:bg-red-400/15 dark:text-red-200",
  teal: "bg-teal-100 text-teal-800 dark:bg-teal-400/15 dark:text-teal-200",
};

interface SelectOptionBadgeProps extends Omit<React.ComponentProps<"span">, "color"> {
  /** The option's color, as the chip's tint; none for a chip such as "+N". */
  color?: SelectOptionColor | null;
}

/** A select/multi-select value chip: tinted with its option's color, the label in its dark shade. */
export const SelectOptionBadge = ({
  children,
  className,
  color = "gray",
  ...props
}: SelectOptionBadgeProps) => (
  <span
    data-slot="select-option-badge"
    className={cn(
      badgeVariants({ variant: "secondary" }),
      "h-auto max-w-full gap-0 rounded-md px-1.5 py-px",
      OPTION_TINT_CLASS_NAMES[color ?? "gray"],
      className,
    )}
    {...props}
  >
    {children}
  </span>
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
        <SelectOptionBadge color={null} className="text-muted-foreground">
          +{hiddenCount}
        </SelectOptionBadge>
      )}
    </div>
  );
};
