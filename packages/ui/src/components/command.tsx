"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { InputGroup, InputGroupAddon } from "@repo/ui/components/input-group";
import { LIST_ROW } from "@repo/ui/lib/popup";
import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import { CheckIcon, SearchIcon } from "lucide-react";
import * as React from "react";

const Command = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) => (
  <CommandPrimitive
    data-slot="command"
    className={cn(
      "flex size-full flex-col overflow-hidden rounded-[inherit] bg-popover text-popover-foreground",
      className,
    )}
    {...props}
  />
);

/** The title and description sit inside the popup, so they exist only while it is open. */
const CommandDialog = ({
  title = "Command Palette",
  description = "Search for a command to run...",
  children,
  className,
  showCloseButton = false,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  title?: string;
  description?: string;
  className?: string;
  showCloseButton?: boolean;
  children: React.ReactNode;
}) => (
  <Dialog {...props}>
    <DialogContent
      className={cn(
        "top-[15vh] translate-y-0 gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-x-0 max-sm:rounded-none max-sm:p-0 sm:max-w-150",
        className,
      )}
      showCloseButton={showCloseButton}
    >
      <DialogHeader className="sr-only">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
);

const CommandInput = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) => (
  <div data-slot="command-input-wrapper" className="border-b">
    <InputGroup variant="command">
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "w-full pr-4.5 pl-2.5 text-search outline-hidden placeholder:text-subtle-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
      <InputGroupAddon>
        <SearchIcon className="size-4 shrink-0 text-subtle-foreground" />
      </InputGroupAddon>
    </InputGroup>
  </div>
);

const CommandList = ({
  className,
  edge = "hard",
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List> & {
  /** How the list ends: cut off, or fading out over its last rows. */
  edge?: "fade" | "hard";
}) => (
  <CommandPrimitive.List
    data-slot="command-list"
    className={cn(
      "glide no-scrollbar max-h-97.5 scroll-py-1.5 overflow-x-hidden overflow-y-auto pt-1.5 pb-2 outline-none",
      edge === "fade" &&
        "pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)]",
      className,
    )}
    {...props}
  />
);

const CommandEmpty = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) => (
  <CommandPrimitive.Empty
    data-slot="command-empty"
    className={cn("py-7 text-center text-(length:--ui-text) text-subtle-foreground", className)}
    {...props}
  />
);

const CommandGroup = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) => (
  <CommandPrimitive.Group
    data-slot="command-group"
    className={cn(
      "overflow-hidden px-1 text-foreground **:[[cmdk-group-heading]]:px-2.5 **:[[cmdk-group-heading]]:pt-2.5 **:[[cmdk-group-heading]]:pb-1.25 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-subtle-foreground",
      className,
    )}
    {...props}
  />
);

/** cmdk's loading row (a progressbar); cmdk wraps its children in a div of their own. */
const CommandLoading = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Loading>) => (
  <CommandPrimitive.Loading
    data-slot="command-loading"
    className={cn(
      "px-4.5 py-2 text-(length:--ui-text) text-muted-foreground *:flex *:items-center *:gap-2 [&_svg:not([class*='size-'])]:size-4",
      className,
    )}
    {...props}
  />
);

const CommandSeparator = ({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) => (
  <CommandPrimitive.Separator
    data-slot="command-separator"
    className={cn("my-1 h-px w-auto bg-border", className)}
    {...props}
  />
);

const CommandItem = ({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item>) => (
  <CommandPrimitive.Item
    data-slot="command-item"
    className={cn(
      LIST_ROW,
      "group/command-item min-h-9 text-muted-foreground in-data-[slot=popover-content]:min-h-8 in-data-[slot=popover-content]:gap-2 data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-40 data-selected:text-foreground [&_svg:not([class*='text-'])]:text-subtle-foreground data-selected:[&_svg:not([class*='text-'])]:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
    <CheckIcon className="ml-auto opacity-0 group-has-data-[slot=command-shortcut]/command-item:hidden group-data-[checked=true]/command-item:opacity-100" />
  </CommandPrimitive.Item>
);

const CommandShortcut = ({ className, ...props }: React.ComponentProps<"span">) => (
  <span
    data-slot="command-shortcut"
    className={cn("ml-auto text-xs text-subtle-foreground", className)}
    {...props}
  />
);

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandLoading,
  CommandShortcut,
  CommandSeparator,
};
