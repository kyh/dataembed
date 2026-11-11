"use client";

import type * as React from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface ItemSelectProps<TValue extends string> {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
  /** The chosen item opens over the trigger (Base UI's default); off, the list drops below it. */
  alignItemWithTrigger?: boolean;
  /** What the trigger shows for the chosen item, in place of its label. */
  children?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  id?: string;
  items: readonly { label: string; value: TValue }[];
  name?: string;
  onValueChange: (value: TValue) => void;
  placeholder?: string;
  size?: "sm" | "default";
  value: TValue | null;
}

/** A select of labelled items, answering with the chosen item's value as its own type. */
export const ItemSelect = <TValue extends string>({
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  alignItemWithTrigger,
  children,
  className,
  disabled,
  id,
  items,
  name,
  onValueChange,
  placeholder,
  size,
  value,
}: ItemSelectProps<TValue>) => (
  <Select<TValue>
    disabled={disabled}
    items={items}
    name={name}
    value={value}
    onValueChange={(next) => {
      if (next !== null) {
        onValueChange(next);
      }
    }}
  >
    <SelectTrigger
      id={id}
      size={size}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      aria-label={ariaLabel}
      className={className}
    >
      <SelectValue placeholder={placeholder} className="truncate">
        {children}
      </SelectValue>
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={alignItemWithTrigger}>
      <SelectGroup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectGroup>
    </SelectContent>
  </Select>
);
