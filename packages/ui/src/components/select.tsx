"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { LIST_POPUP, LIST_ROW } from "@repo/ui/lib/popup";
import { cn } from "cn";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import * as React from "react";

const Select = SelectPrimitive.Root;

const SelectGroup = ({ className, ...props }: SelectPrimitive.Group.Props) => (
  <SelectPrimitive.Group
    data-slot="select-group"
    className={cn("scroll-my-1", className)}
    {...props}
  />
);

const SelectValue = ({ className, ...props }: SelectPrimitive.Value.Props) => (
  <SelectPrimitive.Value
    data-slot="select-value"
    className={cn("flex flex-1 text-left", className)}
    {...props}
  />
);

const SelectTrigger = ({
  className,
  size = "default",
  variant = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default";
  /** `cell` is a grid cell's, with no box; `ghost` a toolbar's. Neither shows the chevron. */
  variant?: "cell" | "default" | "ghost";
}) => (
  <SelectPrimitive.Trigger
    data-slot="select-trigger"
    data-size={size}
    className={cn(
      "group/select-trigger flex h-(--field-height) w-fit items-center justify-between gap-2 rounded-md bg-field pr-2 pl-2.5 text-(length:--ui-text) whitespace-nowrap shadow-(--edge) transition-shadow duration-140 outline-none hover:shadow-(--edge-hover) focus-visible:shadow-(--edge-focus) disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:shadow-(--edge-invalid) data-placeholder:text-subtle-foreground data-popup-open:shadow-(--edge-focus) data-[size=sm]:h-7 data-[size=sm]:rounded-(--control-radius) data-[size=sm]:pr-1.5 data-[size=sm]:pl-2 touch:data-[size=sm]:h-(--control) *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
      variant === "cell" &&
        "items-start border-none p-0 shadow-none focus-visible:ring-0 dark:bg-transparent",
      variant === "ghost" &&
        "bg-transparent font-medium text-muted-foreground shadow-none hover:bg-fill-hover hover:text-foreground hover:shadow-none data-popup-open:bg-fill-hover data-popup-open:text-foreground data-popup-open:shadow-none",
      className,
    )}
    {...props}
  >
    {children}
    {variant === "default" ? (
      <SelectPrimitive.Icon
        render={
          <ChevronDownIcon className="pointer-events-none size-4 text-subtle-foreground transition-transform duration-240 ease-enter group-data-popup-open/select-trigger:rotate-180" />
        }
      />
    ) : null}
  </SelectPrimitive.Trigger>
);

const SelectScrollUpButton = ({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) => (
  <SelectPrimitive.ScrollUpArrow
    data-slot="select-scroll-up-button"
    className={cn(
      "top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
      className,
    )}
    {...props}
  >
    <ChevronUpIcon />
  </SelectPrimitive.ScrollUpArrow>
);

const SelectScrollDownButton = ({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) => (
  <SelectPrimitive.ScrollDownArrow
    data-slot="select-scroll-down-button"
    className={cn(
      "bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
      className,
    )}
    {...props}
  >
    <ChevronDownIcon />
  </SelectPrimitive.ScrollDownArrow>
);

const SelectContent = ({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  >) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Positioner
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      alignItemWithTrigger={alignItemWithTrigger}
      className="isolate z-50"
    >
      <SelectPrimitive.Popup
        data-slot="select-content"
        data-align-trigger={alignItemWithTrigger}
        className={cn(
          LIST_POPUP,
          "w-(--anchor-width) min-w-36 rounded-card data-[align-trigger=true]:animate-none [--glide-radius:var(--control-radius)]",
          className,
        )}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.List>{children}</SelectPrimitive.List>
        <SelectScrollDownButton />
      </SelectPrimitive.Popup>
    </SelectPrimitive.Positioner>
  </SelectPrimitive.Portal>
);

const SelectItem = ({ className, children, ...props }: SelectPrimitive.Item.Props) => (
  <SelectPrimitive.Item
    data-slot="select-item"
    className={cn(
      LIST_ROW,
      "w-full gap-2 rounded-(--control-radius) pr-8 pl-2 data-selected:font-medium *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
      {children}
    </SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator
      render={
        <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center" />
      }
    >
      <CheckIcon className="pointer-events-none" />
    </SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
);

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectTrigger,
  SelectValue,
};
