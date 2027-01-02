"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { Command } from "@repo/ui/components/command";
import { PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "cn";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type * as React from "react";

/**
 * A searchable option list in a popover (a "faceted" picker): field pickers, option filters and
 * column toggles. Fully controlled — each `FacetedItem` says whether it is `checked` and handles
 * its own `onClick` — so it works for single and multiple selection alike.
 */
const FacetedTrigger = ({ className, ...props }: React.ComponentProps<typeof PopoverTrigger>) => (
  <PopoverTrigger
    data-slot="faceted-trigger"
    className={cn("justify-between text-left", className)}
    {...props}
  />
);

/** The popover body: a `Command` over `items`, which the input, list and items render into. */
const FacetedContent = <TItem,>({
  align = "start",
  children,
  className,
  items,
  itemToStringValue,
  label,
}: Pick<React.ComponentProps<typeof PopoverContent>, "align" | "children"> & {
  className?: string;
  items: readonly TItem[];
  itemToStringValue: (item: TItem) => string;
  /** What the options are, for a screen reader. */
  label: string;
}) => (
  <PopoverContent
    data-slot="faceted-content"
    aria-label={label}
    align={align}
    className={cn("w-50 gap-0 p-0", className)}
  >
    <Command items={items} itemToStringValue={itemToStringValue} label={label} className="p-0.5">
      {children}
    </Command>
  </PopoverContent>
);

/** Trailing check mark for a checked item; `children` (e.g. a count) shows when unchecked. */
const FacetedItemIndicator = ({ className, children, ...props }: React.ComponentProps<"span">) => (
  <span
    data-slot="faceted-item-indicator"
    className={cn("ml-auto grid place-items-center *:col-start-1 *:row-start-1", className)}
    {...props}
  >
    {children === undefined ? null : (
      <span className="font-mono text-xs text-muted-foreground group-data-checked/command-item:invisible">
        {children}
      </span>
    )}
    <CheckIcon className="invisible group-data-checked/command-item:visible" />
  </span>
);

const FacetedBadgeList = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="faceted-badge-list"
    className={cn("flex w-max max-w-full flex-wrap items-center gap-1", className)}
    {...props}
  />
);

const FacetedBadge = ({ className, render, ...props }: useRender.ComponentProps<"span">) =>
  useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(
          "flex h-5 w-fit max-w-full min-w-0 items-center justify-center gap-1 rounded-sm bg-fill-selected px-1.5 text-xs font-medium whitespace-nowrap text-foreground [&_svg]:pointer-events-none [&_svg]:size-3 [&_svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: { slot: "faceted-badge" },
  });

/** A chevron for triggers that show the current selection as their label. */
const FacetedChevron = ({ className, ...props }: React.ComponentProps<typeof ChevronDownIcon>) => (
  <ChevronDownIcon
    data-slot="faceted-chevron"
    className={cn("ml-auto size-4 shrink-0 text-muted-foreground", className)}
    {...props}
  />
);

export {
  FacetedBadge,
  FacetedBadgeList,
  FacetedChevron,
  FacetedContent,
  FacetedItemIndicator,
  FacetedTrigger,
};

export {
  CommandEmpty as FacetedEmpty,
  CommandInput as FacetedInput,
  CommandItem as FacetedItem,
  CommandList as FacetedList,
} from "@repo/ui/components/command";

export { Popover as Faceted } from "@repo/ui/components/popover";
