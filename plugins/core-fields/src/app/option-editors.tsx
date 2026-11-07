"use client";

import { useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "cn";
import { z } from "zod";

import { valueText } from "@repo/contract/crm/value-text";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import type { FieldEditorProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import { EDITOR_SURFACE } from "./inline-input";
import { draftToCommit, unlistedValues } from "./multi-select-draft";

const Empty = () => <span className="text-muted-foreground/60">Empty</span>;

const stringListSchema = z.array(z.string());

/** A checkbox that saves as it is toggled. */
export const CheckboxEditor = ({ attribute, onCommit, value }: FieldEditorProps) => (
  <div className="flex h-8 items-center px-2">
    <Checkbox
      aria-label={attribute.label}
      checked={value === true}
      onCheckedChange={(checked) => onCommit(checked)}
    />
  </div>
);

/** One option from the field's list, picked from a menu; "Clear" empties it. */
export const SelectEditor = ({ attribute, onCommit, value }: FieldEditorProps) => {
  const options = attribute.config.options ?? [];
  const current = valueText(value);
  const option = options.find((candidate) => candidate.value === current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(EDITOR_SURFACE, "flex h-8 items-center justify-between gap-2")}
      >
        {current === "" ? (
          <Empty />
        ) : (
          <SelectOptionBadge color={option?.color}>{option?.label ?? current}</SelectOptionBadge>
        )}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={current} onValueChange={(next) => onCommit(next)}>
          {options.map((candidate) => (
            <DropdownMenuRadioItem key={candidate.value} value={candidate.value}>
              <SelectOptionBadge color={candidate.color}>{candidate.label}</SelectOptionBadge>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {current === "" ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onCommit(null)}>Clear</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/**
 * Any options from the field's list, and any saved values since removed from it, so they can be
 * unticked. Toggles build on a local draft while the menu is open and save once when it closes, so
 * quick clicks never race each other's saves (each would otherwise start from the same stale list).
 */
export const MultiSelectEditor = ({ attribute, onCommit, value }: FieldEditorProps) => {
  const options = attribute.config.options ?? [];
  const parsed = stringListSchema.safeParse(value);
  const saved = parsed.success ? parsed.data : [];
  // The open menu's selection; null while closed, so the saved value shows (and follows saves).
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = draft ?? saved;
  const items = [
    ...options,
    ...unlistedValues(options, saved).map((item) => ({
      color: undefined,
      label: item,
      value: item,
    })),
  ];

  const onOpenChange = (open: boolean) => {
    if (open) {
      setDraft(saved);
      return;
    }
    const next = draft === null ? undefined : draftToCommit(attribute.config, draft, saved);
    if (next !== undefined) {
      onCommit(next);
    }
    setDraft(null);
  };
  const toggle = (optionValue: string, checked: boolean) =>
    setDraft((previous) => {
      const base = previous ?? saved;
      const without = base.filter((candidate) => candidate !== optionValue);
      return checked ? [...without, optionValue] : without;
    });
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className={cn(EDITOR_SURFACE, "flex min-h-8 flex-wrap items-center gap-1 text-left")}
      >
        {selected.length === 0 ? (
          <Empty />
        ) : (
          selected.map((item) => {
            const option = options.find((candidate) => candidate.value === item);
            return (
              <SelectOptionBadge key={item} color={option?.color}>
                {option?.label ?? item}
              </SelectOptionBadge>
            );
          })
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {items.map((item) => (
          <DropdownMenuCheckboxItem
            key={item.value}
            checked={selected.includes(item.value)}
            onCheckedChange={(checked) => toggle(item.value, checked)}
            closeOnClick={false}
          >
            <SelectOptionBadge color={item.color}>{item.label}</SelectOptionBadge>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
