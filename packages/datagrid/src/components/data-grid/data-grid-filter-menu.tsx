"use client";

import { FILTER_OPERATOR_LABELS, filterJoinSchema } from "@repo/contract/crm/filter-schema";
import type { FilterCondition, FilterGroup, FilterJoin } from "@repo/contract/crm/filter-schema";
import { ListFilterIcon } from "lucide-react";
import * as React from "react";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Sortable, SortableContent, SortableOverlay } from "@repo/ui/components/sortable";
import { cn } from "cn";

import { useListKeys } from "../../hooks/use-list-keys";
import { useMenuShortcut } from "../../hooks/use-menu-shortcut";
import {
  coerceFilterValue,
  getDefaultFilterCondition,
  getFilterOperators,
  getIsCompleteCondition,
} from "../../lib/filter-utils";
import type { FilterField } from "../../lib/filter-utils";
import { DataGridFilterValue } from "./data-grid-filter-value";
import { FieldPicker, getIsRemoveKey, ItemSelect, MenuRow } from "./data-grid-menu-parts";

/** The contract allows at most fifty conditions. */
const MAX_CONDITIONS = 50;
const JOIN_ITEMS = filterJoinSchema.options.map((join) => ({ label: join, value: join }));
const GRID_COLUMNS = "grid-cols-[4.5rem_9rem_10rem_minmax(11rem,1fr)_2rem_2rem]";

interface KeyedCondition {
  condition: FilterCondition;
  key: string;
}

const getItemKey = (item: KeyedCondition) => item.key;

interface JoinCellProps {
  index: number;
  join: FilterJoin;
  onJoinChange: (join: FilterJoin) => void;
}

/** "Where" for the first condition, the and/or picker for the second, plain text after. */
const JoinCell = ({ index, join, onJoinChange }: JoinCellProps) => {
  if (index === 0) {
    return <span className="text-sm text-muted-foreground">Where</span>;
  }
  if (index > 1) {
    return <span className="text-sm text-muted-foreground">{join}</span>;
  }
  return (
    <ItemSelect
      aria-label="Match all or any conditions"
      className="w-full"
      items={JOIN_ITEMS}
      value={join}
      onValueChange={onJoinChange}
    />
  );
};

interface OperatorPickerProps {
  condition: FilterCondition;
  field: FilterField;
  onConditionChange: (condition: FilterCondition) => void;
}

const OperatorPicker = ({ condition, field, onConditionChange }: OperatorPickerProps) => (
  <ItemSelect
    aria-label={`${field.label} operator`}
    className="w-full"
    items={getFilterOperators(field.variant).map((operator) => ({
      label: FILTER_OPERATOR_LABELS[operator],
      value: operator,
    }))}
    value={condition.operator}
    onValueChange={(operator) =>
      onConditionChange({
        ...condition,
        operator,
        value: coerceFilterValue(operator, condition.value),
      })
    }
  />
);

interface ConditionRowProps {
  fields: FilterField[];
  index: number;
  item: KeyedCondition;
  join: FilterJoin;
  menuId: string;
  onConditionChange: (index: number, condition: FilterCondition) => void;
  onJoinChange: (join: FilterJoin) => void;
  onRemove: (index: number) => void;
}

const ConditionRow = ({
  fields,
  index,
  item,
  join,
  menuId,
  onConditionChange,
  onJoinChange,
  onRemove,
}: ConditionRowProps) => {
  const { condition, key } = item;
  const field = fields.find((candidate) => candidate.id === condition.attributeId);
  const rowId = `${menuId}-${key}`;

  return (
    <MenuRow
      value={key}
      id={rowId}
      label={`${field?.label ?? "field"} filter`}
      className="col-span-full grid grid-cols-subgrid items-center"
      onRemove={() => onRemove(index)}
    >
      <JoinCell index={index} join={join} onJoinChange={onJoinChange} />
      <FieldPicker
        className="w-full"
        fields={fields}
        selectedId={condition.attributeId}
        onSelect={(next) => onConditionChange(index, getDefaultFilterCondition(next))}
      />
      {field ? (
        <OperatorPicker
          condition={condition}
          field={field}
          onConditionChange={(next) => onConditionChange(index, next)}
        />
      ) : (
        <span />
      )}
      <div className="min-w-0">
        {field ? (
          <DataGridFilterValue
            key={`${condition.attributeId}:${condition.operator}`}
            condition={condition}
            field={field}
            inputId={`${rowId}-value`}
            onValueChange={(value) => onConditionChange(index, { ...condition, value })}
          />
        ) : null}
      </div>
    </MenuRow>
  );
};

export interface DataGridFilterMenuProps extends Omit<
  React.ComponentProps<typeof PopoverContent>,
  "onChange"
> {
  disabled?: boolean;
  /** Toggle the menu with Ctrl/Cmd+Shift+F. Defaults to `true`. */
  enableShortcut?: boolean;
  /** The fields that can be filtered (the object's attributes). */
  fields: FilterField[];
  onChange: (value: FilterGroup) => void;
  value: FilterGroup;
}

/**
 * A Notion-style filter list over the contract's `FilterGroup`: conditions joined by and/or,
 * each a field, an operator (per the field's filter variant) and a value; drag to reorder.
 * Controlled — `onChange` gets every edit, including incomplete conditions; send
 * `getActiveFilterGroup(value)` to the server.
 */
export const DataGridFilterMenu = ({
  className,
  disabled,
  enableShortcut = true,
  fields,
  onChange,
  value,
  ...props
}: DataGridFilterMenuProps) => {
  const menuId = React.useId();
  const [open, setOpen] = React.useState(false);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const { conditions, join } = value;
  const listKeys = useListKeys(conditions.length);
  const items = conditions.map((condition, index) => ({
    condition,
    key: listKeys.keys[index] ?? String(index),
  }));
  const activeCount = conditions.filter(getIsCompleteCondition).length;

  useMenuShortcut("f", enableShortcut && !disabled, () => setOpen((previous) => !previous));

  const setConditions = (next: FilterCondition[]) => onChange({ conditions: next, join });

  const onAdd = () => {
    const [field] = fields;
    if (field && conditions.length < MAX_CONDITIONS) {
      listKeys.append();
      setConditions([...conditions, getDefaultFilterCondition(field)]);
    }
  };

  const onRemove = (index: number) => {
    listKeys.remove(index);
    setConditions(conditions.filter((_, itemIndex) => itemIndex !== index));
    addButtonRef.current?.focus();
  };

  const onConditionChange = (index: number, condition: FilterCondition) =>
    setConditions(conditions.map((item, itemIndex) => (itemIndex === index ? condition : item)));

  const onReorder = (next: KeyedCondition[]) => {
    listKeys.reorder(next.map(getItemKey));
    setConditions(next.map((item) => item.condition));
  };

  const onReset = () => {
    listKeys.reset();
    onChange({ conditions: [], join: "and" });
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (getIsRemoveKey(event) && conditions.length > 0) {
      event.preventDefault();
      onRemove(conditions.length - 1);
    }
  };

  const hasConditions = conditions.length > 0;

  return (
    <Sortable value={items} getItemValue={getItemKey} onValueChange={onReorder}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={<Button variant="outline" disabled={disabled} onKeyDown={onTriggerKeyDown} />}
        >
          <ListFilterIcon className="text-muted-foreground" />
          Filter
          {activeCount > 0 && (
            <Badge variant="secondary" className="h-4.5 px-1.5 font-mono text-[10px]">
              {activeCount}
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
              {hasConditions ? "Filters" : "No filters applied"}
            </h4>
            {hasConditions ? null : (
              <p className="text-sm text-muted-foreground">Add filters to narrow down the rows.</p>
            )}
          </div>
          {hasConditions && (
            <SortableContent
              render={
                <ul className={cn("grid max-h-80 gap-2 overflow-y-auto p-1", GRID_COLUMNS)} />
              }
            >
              {items.map((item, index) => (
                <ConditionRow
                  key={item.key}
                  fields={fields}
                  index={index}
                  item={item}
                  join={join}
                  menuId={menuId}
                  onConditionChange={onConditionChange}
                  onJoinChange={(nextJoin) => onChange({ conditions, join: nextJoin })}
                  onRemove={onRemove}
                />
              ))}
            </SortableContent>
          )}
          <div className="flex items-center gap-2">
            <Button
              ref={addButtonRef}
              size="sm"
              onClick={onAdd}
              disabled={fields.length === 0 || conditions.length >= MAX_CONDITIONS}
            >
              Add filter
            </Button>
            {hasConditions && (
              <Button variant="outline" size="sm" onClick={onReset}>
                Reset filters
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <SortableOverlay>
        <div className={cn("grid items-center gap-2", GRID_COLUMNS)}>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="h-8 rounded-md bg-primary/10" />
          ))}
        </div>
      </SortableOverlay>
    </Sortable>
  );
};
