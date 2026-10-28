"use client";

import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { RowHeight } from "@repo/contract/crm/view-schema";
import * as React from "react";

import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "cn";

import { useBadgeOverflow } from "../../hooks/use-badge-overflow";
import { getLineCount } from "../../lib/data-grid-layout";
import type { CellSelectOption } from "../../lib/data-grid-types";
import { getSelectOptionColorClassName } from "../../lib/select-option-colors";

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
      getSelectOptionColorClassName(color),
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
  const optionByValue = React.useMemo(
    () => new Map(options.map((option) => [option.value, option])),
    [options],
  );
  const labels = React.useMemo(
    () => values.map((value) => optionByValue.get(value)?.label ?? value),
    [optionByValue, values],
  );
  const { hiddenCount, visibleLabels } = useBadgeOverflow({
    containerWidth: width,
    labels,
    lineCount: getLineCount(rowHeight),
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
