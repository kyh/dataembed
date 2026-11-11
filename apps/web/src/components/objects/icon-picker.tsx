"use client";

import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "cn";

import { OBJECT_ICON_NAMES } from "@repo/contract/icon";
import type { ObjectIconName } from "@repo/contract/icon";

interface IconPickerProps {
  disabled?: boolean;
  onChange: (icon: ObjectIconName) => void;
  /** The stored icon, which may be a name objects can no longer pick (shown, never offered). */
  value: string;
}

/** A button showing the object's icon that opens a grid of the icons objects can use. */
export const IconPicker = ({ disabled, onChange, value }: IconPickerProps) => (
  <Popover>
    <PopoverTrigger
      disabled={disabled}
      aria-label="Choose an icon"
      className="flex size-9 shrink-0 items-center justify-center rounded-md border border-input bg-input/30 outline-none hover:bg-input/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
    >
      <Icon name={value} className="size-4" />
    </PopoverTrigger>
    <PopoverContent align="start" className="w-auto p-2">
      <div className="grid grid-cols-8 gap-1">
        {OBJECT_ICON_NAMES.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === value}
            aria-label={name}
            title={name}
            onClick={() => onChange(name)}
            className={cn(
              "flex size-8 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50",
              name === value && "bg-accent text-accent-foreground ring-1 ring-ring/40",
            )}
          >
            <Icon name={name} className="size-4" />
          </button>
        ))}
      </div>
    </PopoverContent>
  </Popover>
);
