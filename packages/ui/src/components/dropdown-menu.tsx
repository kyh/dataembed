"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { LIST_POPUP, LIST_ROW } from "@repo/ui/lib/popup";
import { cn } from "cn";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import * as React from "react";

const ITEM = `${LIST_ROW} text-muted-foreground data-highlighted:text-foreground data-highlighted:[&_svg]:text-foreground [&_svg:not([class*='text-'])]:text-subtle-foreground`;

const DropdownMenu = ({ ...props }: MenuPrimitive.Root.Props) => (
  <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
);

const DropdownMenuTrigger = ({ ...props }: MenuPrimitive.Trigger.Props) => (
  <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
);

const DropdownMenuContent = ({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) => (
  <MenuPrimitive.Portal>
    <MenuPrimitive.Positioner
      className="isolate z-50 outline-none"
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
    >
      <MenuPrimitive.Popup
        data-slot="dropdown-menu-content"
        className={cn(LIST_POPUP, "w-(--anchor-width) min-w-42", className)}
        {...props}
      />
    </MenuPrimitive.Positioner>
  </MenuPrimitive.Portal>
);

const DropdownMenuGroup = ({ ...props }: MenuPrimitive.Group.Props) => (
  <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
);

const DropdownMenuLabel = ({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  inset?: boolean;
  /** `row` sits in line with its group's control, as an item's text does. */
  variant?: "default" | "row";
}) => (
  <MenuPrimitive.GroupLabel
    data-slot="dropdown-menu-label"
    data-inset={inset}
    className={cn(
      variant === "default"
        ? "px-2.5 pt-1.5 pb-1 text-xs font-medium text-subtle-foreground data-inset:pl-8"
        : "text-(length:--ui-text) text-muted-foreground",
      className,
    )}
    {...props}
  />
);

const DropdownMenuItem = ({
  className,
  inset,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) => (
  <MenuPrimitive.Item
    data-slot="dropdown-menu-item"
    data-inset={inset}
    data-variant={variant}
    className={cn(
      ITEM,
      "group/dropdown-menu-item data-inset:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:text-destructive data-[variant=destructive]:[&_svg:not([class*='text-'])]:text-destructive",
      className,
    )}
    {...props}
  />
);

/**
 * A menu item that navigates: an `<a>` (compose a router link through `render`). It leaves the
 * menu open by default, since a full page load unmounts it; a client-side navigation keeps the
 * menu mounted, so pass `closeOnClick`.
 */
const DropdownMenuLinkItem = ({ className, ...props }: MenuPrimitive.LinkItem.Props) => (
  <MenuPrimitive.LinkItem
    data-slot="dropdown-menu-link-item"
    className={cn(ITEM, className)}
    {...props}
  />
);

const DropdownMenuSub = ({ ...props }: MenuPrimitive.SubmenuRoot.Props) => (
  <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />
);

const DropdownMenuSubTrigger = ({
  className,
  inset,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean;
}) => (
  <MenuPrimitive.SubmenuTrigger
    data-slot="dropdown-menu-sub-trigger"
    data-inset={inset}
    className={cn(
      ITEM,
      "data-inset:pl-8 data-popup-open:text-foreground data-popup-open:not-data-highlighted:bg-fill-hover data-popup-open:[&_svg]:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
    <ChevronRightIcon className="-mr-0.5 ml-auto size-3.5" />
  </MenuPrimitive.SubmenuTrigger>
);

const DropdownMenuSubContent = ({
  align = "start",
  alignOffset = -3,
  side = "right",
  sideOffset = 0,
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) => (
  <DropdownMenuContent
    data-slot="dropdown-menu-sub-content"
    className={cn("w-auto min-w-24", className)}
    align={align}
    alignOffset={alignOffset}
    side={side}
    sideOffset={sideOffset}
    {...props}
  />
);

const DropdownMenuCheckboxItem = ({
  className,
  children,
  checked,
  inset,
  ...props
}: MenuPrimitive.CheckboxItem.Props & {
  inset?: boolean;
}) => (
  <MenuPrimitive.CheckboxItem
    data-slot="dropdown-menu-checkbox-item"
    data-inset={inset}
    className={cn(
      ITEM,
      "pr-8 data-checked:font-medium data-checked:text-foreground data-inset:pl-8",
      className,
    )}
    checked={checked}
    {...props}
  >
    <span
      className="pointer-events-none absolute right-2.5 flex items-center justify-center"
      data-slot="dropdown-menu-checkbox-item-indicator"
    >
      <MenuPrimitive.CheckboxItemIndicator>
        <CheckIcon />
      </MenuPrimitive.CheckboxItemIndicator>
    </span>
    {children}
  </MenuPrimitive.CheckboxItem>
);

const DropdownMenuRadioGroup = ({ ...props }: MenuPrimitive.RadioGroup.Props) => (
  <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
);

/** A menu's segmented control: a few icons in one track, the chosen one raised. */
const DropdownMenuSegments = ({ className, ...props }: MenuPrimitive.RadioGroup.Props) => (
  <MenuPrimitive.RadioGroup
    data-slot="dropdown-menu-segments"
    className={cn("flex rounded-lg bg-fill-hover p-0.5", className)}
    {...props}
  />
);

const DropdownMenuSegment = ({ className, ...props }: MenuPrimitive.RadioItem.Props) => (
  <MenuPrimitive.RadioItem
    data-slot="dropdown-menu-segment"
    className={cn(
      ITEM,
      "size-6 min-h-0 justify-center rounded-(--control-radius) p-0 data-checked:bg-card data-checked:text-foreground data-checked:shadow-(--edge) dark:data-checked:bg-muted touch:min-h-0 [&_svg:not([class*='size-'])]:size-3.5 data-checked:[&_svg]:text-foreground",
      className,
    )}
    {...props}
  />
);

const DropdownMenuRadioItem = ({
  className,
  children,
  inset,
  ...props
}: MenuPrimitive.RadioItem.Props & {
  inset?: boolean;
}) => (
  <MenuPrimitive.RadioItem
    data-slot="dropdown-menu-radio-item"
    data-inset={inset}
    className={cn(
      ITEM,
      "pr-8 data-checked:font-medium data-checked:text-foreground data-inset:pl-8",
      className,
    )}
    {...props}
  >
    <span
      className="pointer-events-none absolute right-2.5 flex items-center justify-center"
      data-slot="dropdown-menu-radio-item-indicator"
    >
      <MenuPrimitive.RadioItemIndicator>
        <CheckIcon />
      </MenuPrimitive.RadioItemIndicator>
    </span>
    {children}
  </MenuPrimitive.RadioItem>
);

const DropdownMenuSeparator = ({ className, ...props }: MenuPrimitive.Separator.Props) => (
  <MenuPrimitive.Separator
    data-slot="dropdown-menu-separator"
    className={cn("mx-1.5 my-1 h-px bg-border", className)}
    {...props}
  />
);

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSegment,
  DropdownMenuSegments,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
