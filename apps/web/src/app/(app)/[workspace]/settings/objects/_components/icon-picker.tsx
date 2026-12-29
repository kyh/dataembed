"use client";

import { OBJECT_ICON_NAMES } from "@repo/contract/icon";
import type { ObjectIconName } from "@repo/contract/icon";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import { IconOption } from "#/components/settings/icon-option.tsx";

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
      render={<Button variant="secondary" size="icon" className="size-(--field-height)" />}
    >
      <Icon name={value} className="size-4" />
    </PopoverTrigger>
    <PopoverContent align="start" padding="sm" className="w-auto">
      <div className="grid grid-cols-8 gap-1">
        {OBJECT_ICON_NAMES.map((name) => (
          <IconOption
            key={name}
            name={name}
            selected={name === value}
            onSelect={() => {
              onChange(name);
            }}
          />
        ))}
      </div>
    </PopoverContent>
  </Popover>
);
