"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { POPUP } from "@repo/ui/lib/popup";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

const Popover = ({ ...props }: PopoverPrimitive.Root.Props) => (
  <PopoverPrimitive.Root data-slot="popover" {...props} />
);

const PopoverTrigger = ({ ...props }: PopoverPrimitive.Trigger.Props) => (
  <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
);

const popoverContentVariants = cva("flex w-72 flex-col gap-3 text-(length:--ui-text)", {
  defaultVariants: {
    padding: "default",
    variant: "default",
  },
  variants: {
    padding: {
      default: "p-3.5",
      lg: "p-4",
      md: "p-3",
      none: "",
      sm: "p-2",
      xl: "p-6",
    },
    variant: {
      cell: "rounded-none",
      default: "",
      panel: "rounded-xl border border-input bg-card shadow-xl shadow-foreground/5 ring-0",
    },
  },
});

/**
 * `anchor` positions the popup against any element, for popovers opened without a trigger or
 * placed against something else. `container` renders it inside that element, not the body: for a
 * subtree with a theme of its own.
 */
const PopoverContent = ({
  className,
  align = "center",
  alignOffset = 0,
  anchor,
  container,
  padding,
  side = "bottom",
  sideOffset = 4,
  variant,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "anchor" | "side" | "sideOffset"
  > &
  Pick<PopoverPrimitive.Portal.Props, "container"> &
  VariantProps<typeof popoverContentVariants>) => (
  <PopoverPrimitive.Portal container={container}>
    <PopoverPrimitive.Positioner
      align={align}
      alignOffset={alignOffset}
      anchor={anchor}
      side={side}
      sideOffset={sideOffset}
      className="isolate z-50"
    >
      <PopoverPrimitive.Popup
        data-slot="popover-content"
        className={cn(POPUP, popoverContentVariants({ padding, variant }), className)}
        {...props}
      />
    </PopoverPrimitive.Positioner>
  </PopoverPrimitive.Portal>
);

export { Popover, PopoverContent, PopoverTrigger };
