"use client";

import { ChevronsUpDownIcon, GripVerticalIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import { Button } from "@repo/ui/components/button";
import {
  Faceted,
  FacetedContent,
  FacetedEmpty,
  FacetedGroup,
  FacetedInput,
  FacetedItem,
  FacetedItemIndicator,
  FacetedList,
  FacetedTrigger,
} from "@repo/ui/components/faceted";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { SortableItem, SortableItemHandle } from "@repo/ui/components/sortable";
import { cn } from "cn";

import type { SvgIcon } from "../../lib/data-grid-types";

/** Building blocks shared by the filter and sort menus (and the filter value editors). */

/** Delete/Backspace: removes a focused row, or the last row from the menu's trigger. */
export const getIsRemoveKey = (event: React.KeyboardEvent): boolean =>
  event.key === "Backspace" || event.key === "Delete";

interface MenuRowProps {
  children: React.ReactNode;
  className: string;
  /** The row element's id; its remove button controls it. */
  id: string;
  /** Names the row in its buttons' labels, e.g. "Stage filter". */
  label: string;
  onRemove: () => void;
  /** The row's sortable value. */
  value: string;
}

/**
 * A draggable menu row: its fields, then a remove button and a reorder handle. Delete or
 * Backspace on the focused row (not on one of its fields) removes it too.
 */
export const MenuRow = ({ children, className, id, label, onRemove, value }: MenuRowProps) => (
  <SortableItem
    value={value}
    id={id}
    render={
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Delete/Backspace on a focused row removes it (keyboard shortcut for the list item)
      <li
        tabIndex={-1}
        className={className}
        onKeyDown={(event) => {
          if (getIsRemoveKey(event) && event.target === event.currentTarget) {
            event.preventDefault();
            onRemove();
          }
        }}
      />
    }
  >
    {children}
    <Button
      aria-controls={id}
      aria-label={`Remove ${label}`}
      variant="ghost"
      size="icon-sm"
      onClick={onRemove}
    >
      <Trash2Icon />
    </Button>
    <SortableItemHandle
      aria-label={`Reorder ${label}`}
      render={<Button variant="ghost" size="icon-sm" />}
    >
      <GripVerticalIcon />
    </SortableItemHandle>
  </SortableItem>
);

interface MenuField {
  icon?: SvgIcon;
  id: string;
  label: string;
}

interface FieldPickerProps<TField extends MenuField> {
  className: string;
  fields: TField[];
  onSelect: (field: TField) => void;
  selectedId: string;
}

/** A searchable field list behind a button showing the selected field. */
export const FieldPicker = <TField extends MenuField>({
  className,
  fields,
  onSelect,
  selectedId,
}: FieldPickerProps<TField>) => {
  const [open, setOpen] = React.useState(false);
  const selected = fields.find((field) => field.id === selectedId);
  return (
    <Faceted open={open} onOpenChange={setOpen}>
      <FacetedTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn("font-normal", className)}
            aria-label="Field"
          />
        }
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>
          {selected?.label ?? "Unknown field"}
        </span>
        <ChevronsUpDownIcon className="opacity-50" />
      </FacetedTrigger>
      <FacetedContent className="w-52">
        <FacetedInput placeholder="Search fields..." />
        <FacetedList>
          <FacetedEmpty>No fields found.</FacetedEmpty>
          <FacetedGroup>
            {fields.map((field) => (
              <FacetedItem
                key={field.id}
                value={field.id}
                keywords={[field.label]}
                checked={field.id === selectedId}
                onSelect={() => {
                  onSelect(field);
                  setOpen(false);
                }}
              >
                {field.icon
                  ? React.createElement(field.icon, { className: "text-muted-foreground" })
                  : null}
                <span className="truncate">{field.label}</span>
                <FacetedItemIndicator />
              </FacetedItem>
            ))}
          </FacetedGroup>
        </FacetedList>
      </FacetedContent>
    </Faceted>
  );
};

interface ItemSelectProps<TValue extends string> {
  "aria-label": string;
  className: string;
  id?: string;
  items: { label: string; value: TValue }[];
  onValueChange: (value: TValue) => void;
  placeholder?: string;
  value: TValue | null;
}

/** A small select over a fixed list of items. */
export const ItemSelect = <TValue extends string>({
  "aria-label": ariaLabel,
  className,
  id,
  items,
  onValueChange,
  placeholder,
  value,
}: ItemSelectProps<TValue>) => (
  <Select
    items={items}
    value={value}
    onValueChange={(next: string | null) => {
      const item = items.find((candidate) => candidate.value === next);
      if (item) {
        onValueChange(item.value);
      }
    }}
  >
    <SelectTrigger id={id} size="sm" aria-label={ariaLabel} className={className}>
      <SelectValue placeholder={placeholder} className="truncate" />
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false}>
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
