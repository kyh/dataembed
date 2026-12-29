"use client";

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
import { SortableItem, SortableItemHandle } from "@repo/ui/components/sortable";
import { cn } from "cn";
import { ChevronsUpDownIcon, GripVerticalIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import type { SvgIcon } from "../../lib/data-grid-types.ts";

/** Delete/Backspace: removes a focused row, or the last row from the menu's trigger. */
export const getIsRemoveKey = (event: React.KeyboardEvent) =>
  event.key === "Backspace" || event.key === "Delete";

interface MenuRowProps {
  children: React.ReactNode;
  className: string;
  /** The row element's id; its remove button controls it. */
  id: string;
  /** Names the row in its buttons' labels, e.g. "Stage filter". */
  label: string;
  onRemove: () => void;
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
  /** What tells the fields apart; default: their ids. */
  getKey?: (field: TField) => string;
  onSelect: (field: TField) => void;
  /** The selected field's key. */
  selectedId: string;
}

const getFieldId = (field: MenuField) => field.id;

/** A searchable field list behind a button showing the selected field. */
export const FieldPicker = <TField extends MenuField>({
  className,
  fields,
  getKey = getFieldId,
  onSelect,
  selectedId,
}: FieldPickerProps<TField>) => {
  const [open, setOpen] = React.useState(false);
  const selected = fields.find((field) => getKey(field) === selectedId);

  return (
    <Faceted open={open} onOpenChange={setOpen}>
      <FacetedTrigger
        render={
          <Button
            variant="secondary"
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
                key={getKey(field)}
                value={getKey(field)}
                keywords={[field.label]}
                checked={getKey(field) === selectedId}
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
