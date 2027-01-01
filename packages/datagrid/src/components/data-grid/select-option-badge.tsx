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
  amber: "bg-dot-amber",
  blue: "bg-dot-blue",
  gray: "bg-muted-foreground/60",
  green: "bg-dot-green",
  indigo: "bg-dot-indigo",
  orange: "bg-dot-orange",
  pink: "bg-dot-pink",
  purple: "bg-dot-purple",
  red: "bg-dot-red",
  teal: "bg-dot-teal",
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

interface SelectOptionBadgeProps extends Omit<React.ComponentProps<"span">, "color"> {
  /** The option's color, as the chip's dot; none for a chip such as "+N". */
  color?: SelectOptionColor | null;
}

/**
 * A select/multi-select value chip: the soft badge, with its option's color as a dot before it.
 */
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
      "max-w-full pl-1.5 font-normal text-foreground",
      className,
    )}
    {...props}
  >
    {color === null ? null : <SelectOptionDot color={color} />}
    <span className="truncate">{children}</span>
  </span>
);

interface OptionBadgeProps extends Omit<SelectOptionBadgeProps, "children" | "color"> {
  option: CellSelectOption | undefined;
  value: string;
}

/**
 * A select cell's value: its option's chip, or the raw value when no option matches. The chip sits
 * on the middle of the cell's line, level with the text in the cells beside it.
 */
export const OptionBadge = ({ option, value, ...props }: OptionBadgeProps) => (
  <span className="flex h-lh items-center">
    <SelectOptionBadge color={option?.color} {...props}>
      {option?.label ?? value}
    </SelectOptionBadge>
  </span>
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
    <div className="-my-[calc((--spacing(5)-1lh)/2)] flex flex-wrap items-center gap-1 overflow-hidden">
      {visibleLabels.map((label, index) => (
        <SelectOptionBadge
          key={values[index]}
          color={optionByValue.get(values[index] ?? "")?.color}
        >
          {label}
        </SelectOptionBadge>
      ))}
      {hiddenCount > 0 && (
        <SelectOptionBadge color={null} className="text-subtle-foreground">
          +{hiddenCount}
        </SelectOptionBadge>
      )}
    </div>
  );
};
