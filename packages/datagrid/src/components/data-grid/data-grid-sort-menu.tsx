"use client";

import { sortDirectionSchema } from "@repo/contract/crm/filter-schema";
import type { SortDirection, SortItem } from "@repo/contract/crm/filter-schema";
import { ArrowDownUpIcon, ChevronsUpDownIcon, GripVerticalIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import { Badge } from "@repo/ui/components/badge";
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
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import {
  Sortable,
  SortableContent,
  SortableItem,
  SortableItemHandle,
  SortableOverlay,
} from "@repo/ui/components/sortable";
import { cn } from "cn";

import { useMenuShortcut } from "../../hooks/use-menu-shortcut";
import { getIsEditableTarget } from "../../lib/data-grid-dom";
import type { SvgIcon } from "../../lib/data-grid-types";

/** The contract allows at most five sort keys. */
const DEFAULT_MAX_SORTS = 5;
const DIRECTION_ITEMS: { label: string; value: SortDirection }[] = [
  { label: "Ascending", value: "asc" },
  { label: "Descending", value: "desc" },
];

/** A field rows can be sorted by. */
export interface SortField {
  icon?: SvgIcon;
  /** The attribute id; becomes `SortItem.attributeId`. */
  id: string;
  label: string;
}

const getIsRemoveKey = (event: React.KeyboardEvent) =>
  event.key === "Backspace" || event.key === "Delete";

const getSortKey = (sort: SortItem) => sort.attributeId;

interface SortRowProps {
  fields: SortField[];
  menuId: string;
  onRemove: (attributeId: string) => void;
  onSortChange: (attributeId: string, sort: SortItem) => void;
  sort: SortItem;
  sortedIds: Set<string>;
}

const SortRow = ({ fields, menuId, onRemove, onSortChange, sort, sortedIds }: SortRowProps) => {
  const [fieldOpen, setFieldOpen] = React.useState(false);
  const field = fields.find((candidate) => candidate.id === sort.attributeId);
  const label = field?.label ?? "Unknown field";
  const rowId = `${menuId}-${sort.attributeId}`;
  const availableFields = fields.filter(
    (candidate) => candidate.id === sort.attributeId || !sortedIds.has(candidate.id),
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLLIElement>) => {
    if (
      getIsRemoveKey(event) &&
      !getIsEditableTarget(event.target) &&
      event.target === event.currentTarget
    ) {
      event.preventDefault();
      onRemove(sort.attributeId);
    }
  };

  return (
    <SortableItem
      value={sort.attributeId}
      id={rowId}
      render={
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Delete/Backspace on a focused row removes it (keyboard shortcut for the list item)
        <li tabIndex={-1} className="flex items-center gap-2" onKeyDown={onKeyDown} />
      }
    >
      <Faceted open={fieldOpen} onOpenChange={setFieldOpen}>
        <FacetedTrigger
          render={
            <Button variant="outline" size="sm" className="w-44 font-normal" aria-label="Field" />
          }
        >
          <span className={cn("truncate", !field && "text-muted-foreground")}>{label}</span>
          <ChevronsUpDownIcon className="opacity-50" />
        </FacetedTrigger>
        <FacetedContent className="w-52">
          <FacetedInput placeholder="Search fields..." />
          <FacetedList>
            <FacetedEmpty>No fields found.</FacetedEmpty>
            <FacetedGroup>
              {availableFields.map((candidate) => (
                <FacetedItem
                  key={candidate.id}
                  value={candidate.id}
                  keywords={[candidate.label]}
                  checked={candidate.id === sort.attributeId}
                  onSelect={() => {
                    onSortChange(sort.attributeId, { ...sort, attributeId: candidate.id });
                    setFieldOpen(false);
                  }}
                >
                  {candidate.icon
                    ? React.createElement(candidate.icon, { className: "text-muted-foreground" })
                    : null}
                  <span className="truncate">{candidate.label}</span>
                  <FacetedItemIndicator />
                </FacetedItem>
              ))}
            </FacetedGroup>
          </FacetedList>
        </FacetedContent>
      </Faceted>
      <Select
        items={DIRECTION_ITEMS}
        value={sort.direction}
        onValueChange={(value: string | null) => {
          const parsed = sortDirectionSchema.safeParse(value);
          if (parsed.success) {
            onSortChange(sort.attributeId, { ...sort, direction: parsed.data });
          }
        }}
      >
        <SelectTrigger size="sm" aria-label={`${label} sort direction`} className="w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {DIRECTION_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button
        aria-controls={rowId}
        aria-label={`Remove ${label} sort`}
        variant="ghost"
        size="icon-sm"
        onClick={() => onRemove(sort.attributeId)}
      >
        <Trash2Icon />
      </Button>
      <SortableItemHandle
        aria-label={`Reorder ${label} sort`}
        render={<Button variant="ghost" size="icon-sm" />}
      >
        <GripVerticalIcon />
      </SortableItemHandle>
    </SortableItem>
  );
};

export interface DataGridSortMenuProps extends Omit<
  React.ComponentProps<typeof PopoverContent>,
  "onChange"
> {
  disabled?: boolean;
  /** Toggle the menu with Ctrl/Cmd+Shift+S. Defaults to `true`. */
  enableShortcut?: boolean;
  /** The fields rows can be sorted by (sortable attributes only). */
  fields: SortField[];
  /** Most sort keys allowed. Defaults to 5, the contract's limit. */
  maxSorts?: number;
  onChange: (value: SortItem[]) => void;
  value: SortItem[];
}

/**
 * Multi-key sort over the contract's `SortItem[]`, first key first; drag to reorder.
 * Controlled. To drive the grid's header menus from the same state, map with
 * `getSortingState` / `getSortItems` from `lib/view-layout`.
 */
export const DataGridSortMenu = ({
  className,
  disabled,
  enableShortcut = true,
  fields,
  maxSorts = DEFAULT_MAX_SORTS,
  onChange,
  value,
  ...props
}: DataGridSortMenuProps) => {
  const menuId = React.useId();
  const [open, setOpen] = React.useState(false);
  const sortedIds = new Set(value.map(getSortKey));
  const unsortedFields = fields.filter((field) => !sortedIds.has(field.id));

  useMenuShortcut("s", enableShortcut && !disabled, () => setOpen((previous) => !previous));

  const onAdd = () => {
    const [field] = unsortedFields;
    if (field && value.length < maxSorts) {
      onChange([...value, { attributeId: field.id, direction: "asc" }]);
    }
  };

  const onRemove = (attributeId: string) =>
    onChange(value.filter((sort) => sort.attributeId !== attributeId));

  const onSortChange = (attributeId: string, next: SortItem) =>
    onChange(value.map((sort) => (sort.attributeId === attributeId ? next : sort)));

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (getIsRemoveKey(event) && value.length > 0) {
      event.preventDefault();
      onChange([]);
    }
  };

  const hasSorts = value.length > 0;

  return (
    <Sortable value={value} getItemValue={getSortKey} onValueChange={onChange}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={<Button variant="outline" disabled={disabled} onKeyDown={onTriggerKeyDown} />}
        >
          <ArrowDownUpIcon className="text-muted-foreground" />
          Sort
          {hasSorts && (
            <Badge variant="secondary" className="h-4.5 px-1.5 font-mono text-[10px]">
              {value.length}
            </Badge>
          )}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-labelledby={`${menuId}-title`}
          className={cn("w-auto max-w-(--available-width) gap-3.5 p-4 sm:min-w-95", className)}
          {...props}
        >
          <div className="flex flex-col gap-1">
            <h4 id={`${menuId}-title`} className="leading-none font-medium">
              {hasSorts ? "Sort by" : "No sorting applied"}
            </h4>
            {hasSorts ? null : (
              <p className="text-sm text-muted-foreground">Add sorting to order the rows.</p>
            )}
          </div>
          {hasSorts && (
            <SortableContent
              render={<ul className="flex max-h-80 flex-col gap-2 overflow-y-auto p-1" />}
            >
              {value.map((sort) => (
                <SortRow
                  key={sort.attributeId}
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
              disabled={unsortedFields.length === 0 || value.length >= maxSorts}
            >
              Add sort
            </Button>
            {hasSorts && (
              <Button variant="outline" size="sm" onClick={() => onChange([])}>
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
