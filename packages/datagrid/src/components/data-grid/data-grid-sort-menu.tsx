"use client";

import type { SortDirection, SortItem } from "@repo/contract/filter/filter-schema";
import { MAX_SORTS } from "@repo/contract/filter/filter-schema";
import { Button } from "@repo/ui/components/button";
import { ButtonGroup, ButtonGroupText } from "@repo/ui/components/button-group";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Sortable, SortableContent, SortableOverlay } from "@repo/ui/components/sortable";
import { useHotkey } from "@tanstack/react-hotkeys";
import { ArrowDownIcon, ArrowDownUpIcon, ArrowUpIcon } from "lucide-react";
import * as React from "react";

import type { SvgIcon } from "../../lib/data-grid-types.ts";
import { FieldPicker, getIsRemoveKey, MenuRow } from "./data-grid-menu-parts.tsx";

const DIRECTION_ITEMS: { label: string; value: SortDirection }[] = [
  { label: "Ascending", value: "asc" },
  { label: "Descending", value: "desc" },
];

export interface SortField {
  icon?: SvgIcon;
  /** The field id; becomes `SortItem.field`. */
  id: string;
  label: string;
}

const getSortKey = (sort: SortItem) => sort.field;

interface SortRowProps {
  fields: SortField[];
  menuId: string;
  onRemove: (fieldId: string) => void;
  onSortChange: (fieldId: string, sort: SortItem) => void;
  sort: SortItem;
  sortedIds: Set<string>;
}

const SortRow = ({ fields, menuId, onRemove, onSortChange, sort, sortedIds }: SortRowProps) => {
  const label = fields.find((field) => field.id === sort.field)?.label ?? "Unknown field";

  return (
    <MenuRow
      value={sort.field}
      id={`${menuId}-${sort.field}`}
      label={`${label} sort`}
      className="flex items-center gap-2"
      onRemove={() => {
        onRemove(sort.field);
      }}
    >
      <FieldPicker
        className="w-44"
        fields={fields.filter((field) => field.id === sort.field || !sortedIds.has(field.id))}
        selectedId={sort.field}
        onSelect={(field) => {
          onSortChange(sort.field, { ...sort, field: field.id });
        }}
      />
      <ItemSelect
        size="sm"
        alignItemWithTrigger={false}
        aria-label={`${label} sort direction`}
        className="w-32"
        items={DIRECTION_ITEMS}
        value={sort.direction}
        onValueChange={(direction) => {
          onSortChange(sort.field, { ...sort, direction });
        }}
      />
    </MenuRow>
  );
};

export interface DataGridSortMenuProps {
  /** The fields rows can be sorted by (sortable fields only). */
  fields: SortField[];
  onChange: (value: SortItem[]) => void;
  value: SortItem[];
}

/**
 * Multi-key sort over the contract's `SortItem[]`, first key first; drag to reorder;
 * Ctrl/Cmd+Shift+S toggles it. Controlled. To drive the grid's header menus from the same state,
 * pass it as the sorts of `useDataGrid`'s `view`.
 */
export const DataGridSortMenu = ({ fields, onChange, value }: DataGridSortMenuProps) => {
  const menuId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const sortedIds = new Set(value.map(getSortKey));
  const unsortedFields = fields.filter((field) => !sortedIds.has(field.id));

  useHotkey(
    "Mod+Shift+S",
    () => {
      setOpen((previous) => !previous);
    },
    { ignoreInputs: true },
  );

  const onAdd = () => {
    const [field] = unsortedFields;

    if (field && value.length < MAX_SORTS) {
      onChange([...value, { field: field.id, direction: "asc" }]);
    }
  };

  const onRemove = (fieldId: string) => {
    onChange(value.filter((sort) => sort.field !== fieldId));
  };

  const onSortChange = (fieldId: string, next: SortItem) => {
    onChange(value.map((sort) => (sort.field === fieldId ? next : sort)));
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (getIsRemoveKey(event) && value.length > 0) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    }
  };

  const [first] = value;
  const firstLabel = fields.find((field) => field.id === first?.field)?.label ?? "Unknown field";
  const DirectionIcon = first?.direction === "desc" ? ArrowDownIcon : ArrowUpIcon;
  const moreLabel = value.length > 1 ? ` +${value.length - 1}` : "";
  const hasSorts = first !== undefined;

  return (
    <Sortable
      value={value}
      getItemValue={getSortKey}
      onValueChange={(next) => {
        onChange(next);
      }}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <span ref={setAnchor} className="inline-flex shrink-0">
          {hasSorts ? (
            <ButtonGroup>
              <ButtonGroupText className="whitespace-nowrap max-sm:hidden">Sort by</ButtonGroupText>
              <PopoverTrigger
                render={<Button variant="secondary" size="sm" onKeyDown={onTriggerKeyDown} />}
                aria-label={`Sort by ${firstLabel} ${first?.direction === "desc" ? "descending" : "ascending"}${moreLabel}`}
              >
                {firstLabel}
                <DirectionIcon className="text-muted-foreground" />
                {moreLabel === "" ? null : (
                  <span className="text-muted-foreground tabular-nums">{moreLabel.trim()}</span>
                )}
              </PopoverTrigger>
            </ButtonGroup>
          ) : (
            <PopoverTrigger
              render={<Button variant="ghost" size="sm" onKeyDown={onTriggerKeyDown} />}
            >
              <ArrowDownUpIcon data-icon="inline-start" />
              <span className="max-sm:sr-only">Sort</span>
            </PopoverTrigger>
          )}
        </span>
        <PopoverContent
          align="start"
          anchor={anchor}
          aria-labelledby={`${menuId}-title`}
          padding="lg"
          className="w-auto max-w-(--available-width) gap-3.5 sm:min-w-72"
        >
          <div className="flex flex-col gap-1">
            <h4 id={`${menuId}-title`} className="leading-none font-medium">
              {hasSorts ? "Sort by" : "No sorting applied"}
            </h4>
            {hasSorts ? null : (
              <p className="text-sm text-pretty text-muted-foreground">
                Add sorting to order the rows.
              </p>
            )}
          </div>
          {hasSorts && (
            <SortableContent
              render={<ul className="flex max-h-80 flex-col gap-2 overflow-y-auto p-1" />}
            >
              {value.map((sort) => (
                <SortRow
                  key={sort.field}
                  fields={fields}
                  menuId={menuId}
                  onRemove={onRemove}
                  onSortChange={onSortChange}
                  sort={sort}
                  sortedIds={sortedIds}
                />
              ))}
            </SortableContent>
          )}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={onAdd}
              disabled={unsortedFields.length === 0 || value.length >= MAX_SORTS}
            >
              Add sort
            </Button>
            {hasSorts && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onChange([]);
                }}
              >
                Reset sorting
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <SortableOverlay>
        <div className="flex items-center gap-2">
          <div className="h-8 w-44 rounded-md bg-primary/10" />
          <div className="h-8 w-32 rounded-md bg-primary/10" />
          <div className="size-8 rounded-md bg-primary/10" />
          <div className="size-8 rounded-md bg-primary/10" />
        </div>
      </SortableOverlay>
    </Sortable>
  );
};
