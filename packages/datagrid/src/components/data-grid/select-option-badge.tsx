import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type * as React from "react";

import { badgeVariants } from "@repo/ui/components/badge";
import { cn } from "cn";

import { getSelectOptionColorClassName } from "../../lib/select-option-colors";

/** Class names for an option chip; also used by the cheap scroll preview (no component). */
export const getSelectOptionBadgeClassName = (
  color: SelectOptionColor | undefined,
  className?: string,
): string =>
  cn(
    badgeVariants({ variant: "secondary" }),
    "h-auto max-w-full px-1.5 py-px",
    getSelectOptionColorClassName(color),
    className,
  );

interface SelectOptionBadgeProps extends React.ComponentProps<"span"> {
  color?: SelectOptionColor;
}

/** A select/multi-select value chip in its option color. */
export const SelectOptionBadge = ({ className, color, ...props }: SelectOptionBadgeProps) => (
  <span
    data-slot="select-option-badge"
    className={getSelectOptionBadgeClassName(color, className)}
    {...props}
  />
);
