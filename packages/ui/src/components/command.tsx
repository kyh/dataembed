"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { InputGroup, InputGroupAddon } from "@repo/ui/components/input-group";
import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import { CheckIcon, SearchIcon } from "lucide-react";
import * as React from "react";

const Command = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) => (
  <CommandPrimitive
    data-slot="command"
    className={cn(
      "flex size-full flex-col overflow-hidden rounded-xl! bg-popover text-popover-foreground",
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
        "top-[15vh] translate-y-0 gap-0 overflow-hidden rounded-xl! p-0 sm:max-w-[600px]!",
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
    <InputGroup className="h-12! rounded-none! border-0! bg-transparent! ring-0! *:data-[slot=input-group-addon]:pl-4.5!">
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "w-full pr-4.5 pl-2.5 text-[14.5px] outline-hidden placeholder:text-subtle-foreground disabled:cursor-not-allowed disabled:opacity-50",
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
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List>) => (
  <CommandPrimitive.List
    data-slot="command-list"
    className={cn(
      "no-scrollbar max-h-97.5 scroll-py-1.5 overflow-x-hidden overflow-y-auto pt-1.5 pb-2 outline-none",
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
      "overflow-hidden px-1.5 text-foreground **:[[cmdk-group-heading]]:px-3.5 **:[[cmdk-group-heading]]:pt-2.5 **:[[cmdk-group-heading]]:pb-1.25 **:[[cmdk-group-heading]]:text-[11.5px] **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-subtle-foreground",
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
      "group/command-item relative flex min-h-9 cursor-default items-center gap-2.5 rounded-md py-1 pr-2.5 pl-3 text-(length:--ui-text) text-muted-foreground outline-hidden select-none in-data-[slot=popover-content]:min-h-7.5 in-data-[slot=popover-content]:gap-2 in-data-[slot=popover-content]:px-2 data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-fill-selected data-selected:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-subtle-foreground",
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
