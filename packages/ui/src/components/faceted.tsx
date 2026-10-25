"use client";

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { Command as CommandPrimitive } from "cmdk";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type * as React from "react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
  CommandSeparator,
} from "@repo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "cn";

/**
 * A searchable option list in a popover (a "faceted" picker): field pickers, option filters and
 * column toggles. Fully controlled — each `FacetedItem` says whether it is `checked` and handles
 * its own `onSelect` — so it works for single and multiple selection alike.
 */
const Faceted = (props: React.ComponentProps<typeof Popover>) => (
  <Popover data-slot="faceted" {...props} />
);

const FacetedTrigger = ({ className, ...props }: React.ComponentProps<typeof PopoverTrigger>) => (
  <PopoverTrigger
    data-slot="faceted-trigger"
    className={cn("justify-between text-left", className)}
    {...props}
  />
);

type FacetedContentProps = React.ComponentProps<typeof PopoverContent> &
  Pick<React.ComponentProps<typeof Command>, "filter" | "loop" | "shouldFilter">;

const FacetedContent = ({
  className,
  children,
  filter,
  loop,
  shouldFilter,
  ...props
}: FacetedContentProps) => (
  <PopoverContent
    data-slot="faceted-content"
    align="start"
    className={cn("w-50 gap-0 p-0", className)}
    {...props}
  >
    <Command filter={filter} loop={loop} shouldFilter={shouldFilter} className="p-0.5">
      {children}
    </Command>
  </PopoverContent>
);

const FacetedInput = (props: React.ComponentProps<typeof CommandInput>) => (
  <CommandInput data-slot="faceted-input" {...props} />
);

const FacetedList = (props: React.ComponentProps<typeof CommandList>) => (
  <CommandList data-slot="faceted-list" {...props} />
);

const FacetedEmpty = (props: React.ComponentProps<typeof CommandEmpty>) => (
  <CommandEmpty data-slot="faceted-empty" {...props} />
);

const FacetedGroup = (props: React.ComponentProps<typeof CommandGroup>) => (
  <CommandGroup data-slot="faceted-group" {...props} />
);

const FacetedSeparator = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandSeparator>) => (
  <CommandSeparator
    data-slot="faceted-separator"
    className={cn("mx-0 my-0.5 w-full", className)}
    {...props}
  />
);

type FacetedItemProps = React.ComponentProps<typeof CommandPrimitive.Item> & {
  /** Whether this option is part of the current selection. */
  checked?: boolean;
};

const FacetedItem = ({
  checked = false,
  className,
  onMouseDown,
  onPointerDownCapture,
  ...props
}: FacetedItemProps) => (
  <CommandPrimitive.Item
    data-slot="faceted-item"
    data-checked={checked || undefined}
    aria-checked={checked}
    className={cn(
      "group/faceted-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-muted data-selected:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
      className,
    )}
    onMouseDown={(event) => {
      // iOS Safari can emit a mousedown without a pointerdown.
      event.preventDefault();
      onMouseDown?.(event);
    }}
    onPointerDownCapture={(event) => {
      // Keeps focus in the search input instead of moving it to the item.
      event.preventDefault();
      onPointerDownCapture?.(event);
      if (event.pointerType !== "touch") {
        event.currentTarget
          .closest("[cmdk-root]")
          ?.querySelector<HTMLInputElement>("[cmdk-input]")
          ?.focus();
      }
    }}
    {...props}
  />
);

/** Trailing check mark for a checked item; `children` (e.g. a count) shows when unchecked. */
const FacetedItemIndicator = ({ className, children, ...props }: React.ComponentProps<"span">) => (
  <span
    data-slot="faceted-item-indicator"
    className={cn("ml-auto grid place-items-center *:col-start-1 *:row-start-1", className)}
    {...props}
  >
    {children === undefined ? null : (
      <span className="font-mono text-xs text-muted-foreground group-data-checked/faceted-item:invisible">
        {children}
      </span>
    )}
    <CheckIcon className="invisible group-data-checked/faceted-item:visible" />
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
          "flex h-5 w-fit max-w-full min-w-0 items-center justify-center gap-1 rounded-sm bg-input/60 px-1.5 text-xs font-medium whitespace-nowrap text-foreground [&_svg]:pointer-events-none [&_svg]:size-3 [&_svg]:shrink-0",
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
  Faceted,
  FacetedBadge,
  FacetedBadgeList,
  FacetedChevron,
  FacetedContent,
  FacetedEmpty,
  FacetedGroup,
  FacetedInput,
  FacetedItem,
  FacetedItemIndicator,
  FacetedList,
  FacetedSeparator,
  FacetedTrigger,
};
