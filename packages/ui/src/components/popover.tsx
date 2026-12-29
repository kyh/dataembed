"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { POPUP } from "@repo/ui/lib/popup";
import { cn } from "cn";

const Popover = ({ ...props }: PopoverPrimitive.Root.Props) => (
  <PopoverPrimitive.Root data-slot="popover" {...props} />
);

const PopoverTrigger = ({ ...props }: PopoverPrimitive.Trigger.Props) => (
  <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
);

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
  side = "bottom",
  sideOffset = 4,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "anchor" | "side" | "sideOffset"
  > &
  Pick<PopoverPrimitive.Portal.Props, "container">) => (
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
        className={cn(POPUP, "flex w-72 flex-col gap-3 p-3.5 text-(length:--ui-text)", className)}
        {...props}
      />
    </PopoverPrimitive.Positioner>
  </PopoverPrimitive.Portal>
);

export { Popover, PopoverContent, PopoverTrigger };
