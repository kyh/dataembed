"use client";

import { Autocomplete } from "@base-ui/react/autocomplete";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { InputGroup, InputGroupAddon } from "@repo/ui/components/input-group";
import { matchesWords } from "@repo/ui/lib/match-words";
import { LIST_ROW } from "@repo/ui/lib/popup";
import { cn } from "cn";
import { CheckIcon, SearchIcon } from "lucide-react";
import * as React from "react";

type CommandProps<TItem> = Pick<
  Autocomplete.Root.Props<TItem>,
  "children" | "mode" | "onValueChange" | "value"
> & {
  className?: string;
  itemToStringValue: (item: TItem) => string;
  label: string;
} & (
    | { groups: readonly { items: readonly TItem[] }[]; items?: undefined }
    | { groups?: undefined; items: readonly TItem[] }
  );

const CommandLabelContext = React.createContext("");

/**
 * A field over a list that is always open: type to narrow it, arrows to move, Enter to run a row.
 * `label`: what the list is a list of. `itemToStringValue`: the words an item is found by. `mode="none"`: the items come narrowed
 * already. `value`: what is typed, which a pick leaves alone.
 */
const Command = <TItem,>({
  children,
  className,
  groups,
  items,
  itemToStringValue,
  label,
  onValueChange,
  ...props
}: CommandProps<TItem>) => {
  const root = {
    ...props,
    autoHighlight: "always",
    children: (
      <div
        data-slot="command"
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-[inherit] bg-popover text-popover-foreground",
          className,
        )}
      >
        <CommandLabelContext value={label}>{children}</CommandLabelContext>
      </div>
    ),
    filter: (item, query) => matchesWords(query, itemToStringValue(item)),
    inline: true,
    itemToStringValue,
    keepHighlight: true,
    onValueChange: (value, details) => {
      if (details.reason === "item-press") {
        details.cancel();
      } else {
        onValueChange?.(value, details);
      }
    },
    open: true,
  } satisfies Omit<Autocomplete.Root.Props<TItem>, "items">;

  return groups === undefined ? (
    <Autocomplete.Root {...root} items={items} />
  ) : (
    <Autocomplete.Root {...root} items={groups} />
  );
};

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

const CommandInput = ({ className, ...props }: Autocomplete.Input.Props) => (
  <div data-slot="command-input-wrapper" className="border-b">
    <InputGroup variant="command">
      <Autocomplete.Input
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

/** `children`: what draws one of the items, or one of the groups. */
const CommandList = ({
  className,
  edge = "hard",
  ...props
}: Autocomplete.List.Props & {
  /** How the list ends: cut off, or fading out over its last rows. */
  edge?: "fade" | "hard";
}) => (
  <Autocomplete.List
    data-slot="command-list"
    aria-label={React.use(CommandLabelContext)}
    className={cn(
      "glide no-scrollbar max-h-97.5 scroll-py-1.5 overscroll-contain overflow-x-hidden overflow-y-auto px-1 pt-1.5 pb-2 outline-none data-empty:p-0",
      edge === "fade" &&
        "pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.75rem),transparent)]",
      className,
    )}
    {...props}
  />
);

/** Says so when nothing is left. It stays in the page, empty, so a screen reader hears it arrive. */
const CommandEmpty = ({ className, ...props }: Autocomplete.Empty.Props) => (
  <Autocomplete.Empty
    data-slot="command-empty"
    className={cn(
      "py-7 text-center text-(length:--ui-text) text-subtle-foreground empty:p-0",
      className,
    )}
    {...props}
  />
);

const CommandGroup = ({ className, ...props }: Autocomplete.Group.Props) => (
  <Autocomplete.Group
    data-slot="command-group"
    className={cn("text-foreground", className)}
    {...props}
  />
);

const CommandGroupLabel = ({ className, ...props }: Autocomplete.GroupLabel.Props) => (
  <Autocomplete.GroupLabel
    data-slot="command-group-label"
    className={cn("px-2.5 pt-2.5 pb-1.25 text-xs font-medium text-subtle-foreground", className)}
    {...props}
  />
);

/** The items of its group that are left. */
const CommandCollection = (props: Autocomplete.Collection.Props) => (
  <Autocomplete.Collection {...props} />
);

/** What the list is doing, such as a search still under way, said aloud as it changes. */
const CommandStatus = ({ className, ...props }: Autocomplete.Status.Props) => (
  <Autocomplete.Status
    data-slot="command-status"
    className={cn(
      "flex items-center gap-2 px-4.5 py-2 text-(length:--ui-text) text-muted-foreground empty:p-0 [&_svg:not([class*='size-'])]:size-4",
      className,
    )}
    {...props}
  />
);

/** A row. `checked`: whether what it picks is picked; its `CommandItemCheck` shows it. */
const CommandItem = ({
  checked,
  className,
  ...props
}: Autocomplete.Item.Props & { checked?: boolean }) => (
  <Autocomplete.Item
    data-slot="command-item"
    data-checked={checked === true ? true : undefined}
    aria-checked={checked}
    className={cn(
      LIST_ROW,
      "group/command-item min-h-9 text-muted-foreground in-data-[slot=popover-content]:min-h-8 in-data-[slot=popover-content]:gap-2 data-highlighted:text-foreground [&_svg:not([class*='text-'])]:text-subtle-foreground data-highlighted:[&_svg:not([class*='text-'])]:text-foreground",
      className,
    )}
    {...props}
  />
);

const CommandItemCheck = ({ className, ...props }: React.ComponentProps<typeof CheckIcon>) => (
  <CheckIcon
    data-slot="command-item-check"
    aria-hidden="true"
    className={cn("ml-auto opacity-0 group-data-checked/command-item:opacity-100", className)}
    {...props}
  />
);

const CommandSeparator = ({ className, ...props }: Autocomplete.Separator.Props) => (
  <Autocomplete.Separator
    data-slot="command-separator"
    className={cn("-mx-1 my-1 h-px bg-border", className)}
    {...props}
  />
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
  CommandCollection,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemCheck,
  CommandList,
  CommandSeparator,
  CommandShortcut,
  CommandStatus,
};
