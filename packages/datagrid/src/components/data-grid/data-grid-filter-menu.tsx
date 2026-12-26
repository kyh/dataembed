"use client";

import {
  activeFilterGroup,
  CONDITION_NEEDS,
  conditionStatus,
  entryStatus,
  filterJoinSchema,
  MAX_FILTER_CONDITIONS,
} from "@repo/contract/filter/filter-schema";
import type {
  EntryStatus,
  FilterCondition,
  FilterEntry,
  FilterGroup,
  FilterJoin,
} from "@repo/contract/filter/filter-schema";
import type { SqlCondition } from "@repo/contract/filter/sql-condition";
import { isSqlCondition } from "@repo/contract/filter/sql-condition";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Sortable, SortableContent, SortableOverlay } from "@repo/ui/components/sortable";
import { useHotkey } from "@tanstack/react-hotkeys";
import { cn } from "cn";
import { CodeIcon, ListFilterIcon } from "lucide-react";
import * as React from "react";

import { useBufferedValue } from "../../hooks/use-buffered-value.ts";
import { useListKeys } from "../../hooks/use-list-keys.ts";
import {
  coerceFilterValue,
  filterPathText,
  getConditionFieldKey,
  getDefaultFilterCondition,
  getFilterFieldKey,
  getFilterOperators,
  getOperatorLabel,
  withFilterPath,
} from "../../lib/filter-utils.ts";
import type { FilterField } from "../../lib/filter-utils.ts";
import { DataGridFilterValue } from "./data-grid-filter-value.tsx";
import { FieldPicker, getIsRemoveKey, MenuRow } from "./data-grid-menu-parts.tsx";

const JOIN_ITEMS = filterJoinSchema.options.map((join) => ({ label: join, value: join }));
const GRID_COLUMNS = "grid-cols-[4.5rem_11rem_10rem_minmax(11rem,1fr)_2rem_2rem]";
const TYPING_PAUSE_MS = 300;

interface KeyedCondition<T extends FilterEntry = FilterEntry> {
  condition: T;
  key: string;
}

const getItemKey = (item: KeyedCondition) => item.key;

interface JoinCellProps {
  index: number;
  join: FilterJoin;
  onJoinChange: (join: FilterJoin) => void;
}

const JoinCell = ({ index, join, onJoinChange }: JoinCellProps) => {
  if (index === 0) {
    return <span className="text-sm text-muted-foreground">Where</span>;
  }

  if (index > 1) {
    return <span className="text-sm text-muted-foreground">{join}</span>;
  }

  return (
    <ItemSelect
      size="sm"
      alignItemWithTrigger={false}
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
    size="sm"
    alignItemWithTrigger={false}
    aria-label={`${field.label} operator`}
    className="w-full"
    items={getFilterOperators(field, condition).map((operator) => ({
      label: getOperatorLabel(operator, condition),
      value: operator,
    }))}
    value={condition.operator}
    onValueChange={(operator) => {
      onConditionChange({
        ...condition,
        operator,
        value: coerceFilterValue(operator, condition.value),
      });
    }}
  />
);

interface ConditionRowProps {
  fields: FilterField[];
  index: number;
  item: KeyedCondition<FilterCondition>;
  join: FilterJoin;
  menuId: string;
  onConditionChange: (index: number, condition: FilterCondition) => void;
  onConditionInput: (index: number, condition: FilterCondition) => void;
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
  onConditionInput,
  onJoinChange,
  onRemove,
}: ConditionRowProps) => {
  const { condition, key } = item;
  const fieldKey = getConditionFieldKey(condition);
  const field = fields.find((candidate) => getFilterFieldKey(candidate) === fieldKey);
  const rowId = `${menuId}-${key}`;
  const status = conditionStatus(condition);
  const [pathDraft, setPathDraft] = React.useState("");

  return (
    <MenuRow
      value={key}
      id={rowId}
      label={`${field?.label ?? "field"} filter`}
      className="col-span-full grid grid-cols-subgrid items-center"
      onRemove={() => {
        onRemove(index);
      }}
    >
      <JoinCell index={index} join={join} onJoinChange={onJoinChange} />
      <FieldPicker
        className="w-full"
        fields={fields}
        getKey={getFilterFieldKey}
        selectedId={fieldKey}
        onSelect={(next) => {
          onConditionChange(index, getDefaultFilterCondition(next));
        }}
      />
      {field ? (
        <OperatorPicker
          condition={condition}
          field={field}
          onConditionChange={(next) => {
            onConditionChange(index, next);
          }}
        />
      ) : (
        <span />
      )}
      <div className="flex min-w-0 items-center gap-2">
        {field?.takesPath === true ? (
          <Input
            id={`${rowId}-path`}
            aria-label={`${field.label} path`}
            placeholder="Path, e.g. address.city"
            value={filterPathText(condition.path, pathDraft)}
            className="h-8 w-36 shrink-0"
            onChange={(event) => {
              setPathDraft(event.target.value);
              onConditionInput(index, withFilterPath(field, condition, event.target.value));
            }}
          />
        ) : null}
        {field ? (
          <DataGridFilterValue
            condition={condition}
            field={field}
            inputId={`${rowId}-value`}
            onValueChange={(value) => {
              onConditionChange(index, { ...condition, value });
            }}
            onValueInput={(value) => {
              onConditionInput(index, { ...condition, value });
            }}
          />
        ) : null}
      </div>
      {field && status.kind === "incomplete" ? (
        <p className="col-start-2 col-end-5 row-start-2 text-xs text-muted-foreground">
          Not applied: needs {CONDITION_NEEDS[status.needs]}
        </p>
      ) : null}
    </MenuRow>
  );
};

interface SqlConditionRowProps {
  condition: SqlCondition;
  index: number;
  itemKey: string;
  join: FilterJoin;
  menuId: string;
  onConditionInput: (index: number, condition: SqlCondition) => void;
  onJoinChange: (join: FilterJoin) => void;
  onRemove: (index: number) => void;
}

const notAppliedReason = (status: EntryStatus) => {
  switch (status.kind) {
    case "active": {
      return null;
    }

    case "refused": {
      return status.problem;
    }

    case "incomplete": {
      return `needs ${CONDITION_NEEDS[status.needs]}`;
    }

    default: {
      return status satisfies never;
    }
  }
};

const SqlConditionRow = ({
  condition,
  index,
  itemKey,
  join,
  menuId,
  onConditionInput,
  onJoinChange,
  onRemove,
}: SqlConditionRowProps) => {
  const rowId = `${menuId}-${itemKey}`;
  const reason = notAppliedReason(entryStatus(condition));

  return (
    <MenuRow
      value={itemKey}
      id={rowId}
      label="SQL condition"
      className="col-span-full grid grid-cols-subgrid items-center"
      onRemove={() => {
        onRemove(index);
      }}
    >
      <JoinCell index={index} join={join} onJoinChange={onJoinChange} />
      <Input
        id={`${rowId}-sql`}
        aria-label="SQL condition"
        placeholder="amount > 1000 AND closed_at IS NULL"
        value={condition.sql}
        spellCheck={false}
        className="col-span-3 h-8 font-mono text-xs"
        onChange={(event) => {
          onConditionInput(index, { sql: event.target.value });
        }}
      />
      {reason === null ? null : (
        <p className="col-start-2 col-end-5 row-start-2 text-xs text-muted-foreground">
          Not applied: {reason}
        </p>
      )}
    </MenuRow>
  );
};

export interface DataGridFilterMenuProps {
  /** Above the conditions: the host's own way to fill them in (Ask AI). */
  assist?: React.ReactNode;
  /** The fields that can be filtered (the object's fields). */
  fields: FilterField[];
  onChange: (value: FilterGroup) => void;
  /** Whether it offers "Write a SQL condition"; it does unless told not to. */
  offersSql?: boolean;
  value: FilterGroup;
}

/**
 * A Notion-style filter list over the contract's `FilterGroup`: conditions joined by and/or,
 * each a field, an operator (per the field's filter variant) and a value; drag to reorder;
 * Ctrl/Cmd+Shift+F toggles it. Controlled — `onChange` gets every edit, incomplete conditions
 * included, and never drops one: picks at once, typing once it pauses, when the menu closes or
 * when it unmounts. Query `activeFilterGroup(value)` from `@repo/contract/filter/filter-schema`; a
 * row still missing its value says it isn't applied.
 */
export const DataGridFilterMenu = ({
  assist,
  fields,
  offersSql = true,
  onChange,
  value,
}: DataGridFilterMenuProps) => {
  const menuId = React.useId();
  const [open, setOpen] = React.useState(false);
  const addButtonRef = React.useRef<HTMLButtonElement>(null);
  const filter = useBufferedValue(value, onChange, TYPING_PAUSE_MS);
  const { conditions, join } = filter.value;
  const listKeys = useListKeys(conditions.length);

  const items = conditions.map((condition, index) => ({
    condition,
    key: listKeys.keys[index] ?? String(index),
  }));

  const activeCount = activeFilterGroup(filter.value).conditions.length;

  useHotkey(
    "Mod+Shift+F",
    () => {
      filter.flush();
      setOpen((previous) => !previous);
    },
    { ignoreInputs: true },
  );

  const withConditions = (next: FilterEntry[]) => ({ conditions: next, join });

  const withCondition = (index: number, condition: FilterEntry) =>
    withConditions(conditions.map((item, itemIndex) => (itemIndex === index ? condition : item)));

  const onAdd = () => {
    const [field] = fields;

    if (field && conditions.length < MAX_FILTER_CONDITIONS) {
      filter.commit(withConditions([...conditions, getDefaultFilterCondition(field)]));
    }
  };

  const onAddSql = () => {
    if (conditions.length < MAX_FILTER_CONDITIONS) {
      filter.commit(withConditions([...conditions, { sql: "" }]));
    }
  };

  const onRemove = (index: number) => {
    listKeys.remove(index);
    filter.commit(withConditions(conditions.filter((_, itemIndex) => itemIndex !== index)));
    addButtonRef.current?.focus();
  };

  const onConditionChange = (index: number, condition: FilterEntry) => {
    filter.commit(withCondition(index, condition));
  };

  const onConditionInput = (index: number, condition: FilterEntry) => {
    filter.input(withCondition(index, condition));
  };

  const onJoinChange = (nextJoin: FilterJoin) => {
    filter.commit({ conditions, join: nextJoin });
  };

  const onReorder = (next: KeyedCondition[]) => {
    listKeys.reorder(next.map(getItemKey));
    filter.commit(withConditions(next.map((item) => item.condition)));
  };

  const onReset = () => {
    filter.commit({ conditions: [], join: "and" });
  };

  const onOpenChange = (next: boolean) => {
    filter.flush();
    setOpen(next);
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
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger render={<Button variant="ghost" size="sm" onKeyDown={onTriggerKeyDown} />}>
          <ListFilterIcon />
          <span className="max-sm:sr-only">Filter</span>
          {activeCount > 0 && (
            <Badge variant="secondary" className="h-4.5 px-1.5 font-mono text-[10px]">
              {activeCount}
            </Badge>
          )}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-labelledby={`${menuId}-title`}
          className="w-auto max-w-(--available-width) gap-3.5 p-4 sm:min-w-95"
        >
          <div className="flex flex-col gap-1">
            <h4 id={`${menuId}-title`} className="leading-none font-medium">
              {hasConditions ? "Filters" : "No filters applied"}
            </h4>
            {hasConditions ? null : (
              <p className="text-sm text-muted-foreground">Add filters to narrow down the rows.</p>
            )}
          </div>
          {assist}
          {hasConditions && (
            <SortableContent
              render={
                <ul className={cn("grid max-h-80 gap-2 overflow-y-auto p-1", GRID_COLUMNS)} />
              }
            >
              {items.map(({ condition, key }, index) =>
                isSqlCondition(condition) ? (
                  <SqlConditionRow
                    key={key}
                    condition={condition}
                    index={index}
                    itemKey={key}
                    join={join}
                    menuId={menuId}
                    onConditionInput={onConditionInput}
                    onJoinChange={onJoinChange}
                    onRemove={onRemove}
                  />
                ) : (
                  <ConditionRow
                    key={key}
                    fields={fields}
                    index={index}
                    item={{ condition, key }}
                    join={join}
                    menuId={menuId}
                    onConditionChange={onConditionChange}
                    onConditionInput={onConditionInput}
                    onJoinChange={onJoinChange}
                    onRemove={onRemove}
                  />
                ),
              )}
            </SortableContent>
          )}
          <div className="flex items-center gap-2">
            <Button
              ref={addButtonRef}
              size="sm"
              onClick={onAdd}
              disabled={fields.length === 0 || conditions.length >= MAX_FILTER_CONDITIONS}
            >
              Add filter
            </Button>
            {offersSql ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onAddSql}
                disabled={conditions.length >= MAX_FILTER_CONDITIONS}
              >
                <CodeIcon />
                Write a SQL condition
              </Button>
            ) : null}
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
