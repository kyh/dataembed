"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { LIST_POPUP } from "@repo/ui/lib/popup";
import { cn } from "cn";

const ContextMenu = ({ ...props }: ContextMenuPrimitive.Root.Props) => (
  <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
);

const ContextMenuTrigger = ({ ...props }: ContextMenuPrimitive.Trigger.Props) => (
  <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
);

/** Its items are the dropdown menu's (`DropdownMenuItem`, `DropdownMenuLabel`, …): one menu, two triggers. */
const ContextMenuContent = ({ className, ...props }: ContextMenuPrimitive.Popup.Props) => (
  <ContextMenuPrimitive.Portal>
    <ContextMenuPrimitive.Positioner className="isolate z-50 outline-none">
      <ContextMenuPrimitive.Popup
        data-slot="context-menu-content"
        className={cn(LIST_POPUP, "min-w-48", className)}
        {...props}
      />
    </ContextMenuPrimitive.Positioner>
  </ContextMenuPrimitive.Portal>
);

export { ContextMenu, ContextMenuTrigger, ContextMenuContent };
