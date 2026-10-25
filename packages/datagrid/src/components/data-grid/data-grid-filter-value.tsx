"use client";

import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import { CalendarIcon } from "lucide-react";
import * as React from "react";
import type { DateRange } from "react-day-picker";

import { Button } from "@repo/ui/components/button";
import { Calendar } from "@repo/ui/components/calendar";
import {
  Faceted,
  FacetedBadge,
  FacetedBadgeList,
  FacetedChevron,
  FacetedContent,
  FacetedEmpty,
  FacetedGroup,
  FacetedInput,
  FacetedItem,
  FacetedItemIndicator,
  FacetedList,
  FacetedTrigger,
} from "@repo/ui/components/faceted";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { cn } from "cn";

import { useDebouncedCallback } from "../../hooks/use-debounced-callback";
import { formatDateToString, parseLocalDate } from "../../lib/data-grid-values";
import {
  formatRelativeDateValue,
  getIsListOperator,
  getIsValuelessOperator,
  parseRelativeDateValue,
  RELATIVE_DATE_UNITS,
} from "../../lib/filter-utils";
import type { FilterField, RelativeDateUnit } from "../../lib/filter-utils";
import { SelectOptionBadge } from "./select-option-badge";

const INPUT_DEBOUNCE_MS = 300;
const BOOLEAN_ITEMS = [
  { label: "True", value: "true" },
  { label: "False", value: "false" },
];
const RELATIVE_UNIT_ITEMS = RELATIVE_DATE_UNITS.map((unit) => ({ label: unit, value: unit }));

const getIsRelativeDateUnit = (unit: string | null): unit is RelativeDateUnit =>
  RELATIVE_DATE_UNITS.some((candidate) => candidate === unit);

export interface FilterValueProps {
  condition: FilterCondition;
  field: FilterField;
  inputId: string;
  onValueChange: (value: FilterCondition["value"]) => void;
}

const getValueList = (value: FilterCondition["value"]): string[] =>
  Array.isArray(value) ? value : [value];

const getRangeValues = (value: FilterCondition["value"]): [string, string] => {
  const [start = "", end = ""] = getValueList(value);
  return [start, end];
};

const formatFilterDate = (value: string): string =>
  parseLocalDate(value)?.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }) ?? "";

/** Text and number values; typing is debounced so each keystroke isn't a query. */
const TypedValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const onChange = useDebouncedCallback(onValueChange, INPUT_DEBOUNCE_MS);
  const type = field.variant === "number" ? "number" : "text";

  if (condition.operator === "isBetween") {
    const [min, max] = getRangeValues(condition.value);
    // Read both bounds from the inputs so quick edits to one don't drop the other.
    const onRangeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const inputs = event.currentTarget.parentElement?.querySelectorAll("input");
      onChange([inputs?.[0]?.value ?? "", inputs?.[1]?.value ?? ""]);
    };
    return (
      <div className="flex w-full items-center gap-2">
        <Input
          id={`${inputId}-min`}
          type={type}
          aria-label={`${field.label} from`}
          placeholder="From"
          defaultValue={min}
          className="h-8 min-w-20"
          onChange={onRangeChange}
        />
        <Input
          id={`${inputId}-max`}
          type={type}
          aria-label={`${field.label} to`}
          placeholder="To"
          defaultValue={max}
          className="h-8 min-w-20"
          onChange={onRangeChange}
        />
      </div>
    );
  }

  return (
    <Input
      id={inputId}
      type={type}
      inputMode={type === "number" ? "decimal" : undefined}
      aria-label={`${field.label} filter value`}
      placeholder="Enter a value..."
      defaultValue={getValueList(condition.value)[0] ?? ""}
      className="h-8"
      onChange={(event) => onChange(event.target.value)}
    />
  );
};

const BooleanValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => (
  <Select
    items={BOOLEAN_ITEMS}
    value={Array.isArray(condition.value) ? null : condition.value || null}
    onValueChange={(value: string | null) => onValueChange(value ?? "")}
  >
    <SelectTrigger id={inputId} size="sm" aria-label={`${field.label} value`} className="w-full">
      <SelectValue placeholder="Select value" />
    </SelectTrigger>
    <SelectContent>
      <SelectGroup>
        {BOOLEAN_ITEMS.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectGroup>
    </SelectContent>
  </Select>
);

/** Options for select / multi-select fields: a single option for `is`, several for `is any of`. */
const OptionsValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const [open, setOpen] = React.useState(false);
  const isList = getIsListOperator(condition.operator);
  const selected = getValueList(condition.value).filter((item) => item !== "");
  const options = field.options ?? [];
  const optionByValue = new Map(options.map((option) => [option.value, option]));

  const onSelect = (value: string) => {
    if (!isList) {
      onValueChange(value);
      setOpen(false);
      return;
    }
    onValueChange(
      selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value],
    );
  };

  return (
    <Faceted open={open} onOpenChange={setOpen}>
      <FacetedTrigger
        render={
          <Button
            id={inputId}
            aria-label={`${field.label} filter values`}
            variant="outline"
            size="sm"
            className="w-full font-normal"
          />
        }
      >
        {selected.length === 0 ? (
          <span className="truncate text-muted-foreground">
            {isList ? "Select options..." : "Select option..."}
          </span>
        ) : (
          <FacetedBadgeList>
            {selected.length > 2 ? (
              <FacetedBadge>{selected.length} selected</FacetedBadge>
            ) : (
              selected.map((value) => (
                <FacetedBadge key={value}>
                  <span className="truncate">{optionByValue.get(value)?.label ?? value}</span>
                </FacetedBadge>
              ))
            )}
          </FacetedBadgeList>
        )}
        <FacetedChevron />
      </FacetedTrigger>
      <FacetedContent className="w-56">
        <FacetedInput
          aria-label={`Search ${field.label} options`}
          placeholder="Search options..."
        />
        <FacetedList>
          <FacetedEmpty>No options found.</FacetedEmpty>
          <FacetedGroup>
            {options.map((option) => (
              <FacetedItem
                key={option.value}
                value={option.value}
                keywords={[option.label]}
                checked={selected.includes(option.value)}
                onSelect={() => onSelect(option.value)}
              >
                <SelectOptionBadge color={option.color}>{option.label}</SelectOptionBadge>
                <FacetedItemIndicator />
              </FacetedItem>
            ))}
          </FacetedGroup>
        </FacetedList>
      </FacetedContent>
    </Faceted>
  );
};

/** `"<n> <unit>"` — negative amounts reach into the past (e.g. "-7 days"). */
const RelativeDateValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const parsed = parseRelativeDateValue(getValueList(condition.value)[0] ?? "");
  const [unit, setUnit] = React.useState<RelativeDateUnit>(parsed?.unit ?? "days");
  const [amount, setAmount] = React.useState(parsed ? String(parsed.amount) : "");
  const commit = useDebouncedCallback((nextAmount: string, nextUnit: RelativeDateUnit) => {
    const value = nextAmount.trim() === "" ? Number.NaN : Math.trunc(Number(nextAmount));
    onValueChange(Number.isFinite(value) ? formatRelativeDateValue(value, nextUnit) : "");
  }, INPUT_DEBOUNCE_MS);

  return (
    <div className="flex w-full items-center gap-2">
      <Input
        id={inputId}
        type="number"
        step={1}
        aria-label={`${field.label} days, weeks or months from today`}
        placeholder="-7"
        value={amount}
        className="h-8 min-w-16"
        onChange={(event) => {
          setAmount(event.target.value);
          commit(event.target.value, unit);
        }}
      />
      <Select
        items={RELATIVE_UNIT_ITEMS}
        value={unit}
        onValueChange={(next: string | null) => {
          if (getIsRelativeDateUnit(next)) {
            setUnit(next);
            commit(amount, next);
          }
        }}
      >
        <SelectTrigger size="sm" aria-label="Unit" className="w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {RELATIVE_UNIT_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
};

const DateValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const [open, setOpen] = React.useState(false);
  const isRange = condition.operator === "isBetween";
  const [start, end] = getRangeValues(condition.value);
  const startDate = parseLocalDate(start) ?? undefined;
  const endDate = parseLocalDate(end) ?? undefined;
  let label = formatFilterDate(start);
  if (isRange && end) {
    label = `${label || "…"} – ${formatFilterDate(end)}`;
  }

  const onRangeSelect = (range: DateRange | undefined) =>
    onValueChange([
      range?.from ? formatDateToString(range.from) : "",
      range?.to ? formatDateToString(range.to) : "",
    ]);

  const onDateSelect = (date: Date | undefined) => {
    onValueChange(date ? formatDateToString(date) : "");
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={inputId}
            aria-label={`${field.label} date`}
            variant="outline"
            size="sm"
            className={cn("w-full justify-start font-normal", !label && "text-muted-foreground")}
          />
        }
      >
        <CalendarIcon />
        <span className="truncate">{label || (isRange ? "Pick dates" : "Pick a date")}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        {isRange ? (
          <Calendar
            autoFocus
            captionLayout="dropdown"
            mode="range"
            selected={startDate ? { from: startDate, to: endDate } : undefined}
            onSelect={onRangeSelect}
          />
        ) : (
          <Calendar
            autoFocus
            captionLayout="dropdown"
            mode="single"
            selected={startDate}
            onSelect={onDateSelect}
          />
        )}
      </PopoverContent>
    </Popover>
  );
};

/** The value editor for a condition, by field variant and operator. */
export const DataGridFilterValue = (props: FilterValueProps) => {
  const { condition, field, inputId } = props;
  if (getIsValuelessOperator(condition.operator)) {
    return (
      <output
        id={inputId}
        aria-label={`${field.label} ${condition.operator === "isEmpty" ? "is empty" : "is not empty"}`}
        className="block h-8 w-full rounded-md border border-dashed border-input"
      />
    );
  }
  switch (field.variant) {
    case "boolean": {
      return <BooleanValue {...props} />;
    }
    case "select":
    case "multiSelect": {
      return <OptionsValue {...props} />;
    }
    case "date": {
      return condition.operator === "isRelativeToToday" ? (
        <RelativeDateValue {...props} />
      ) : (
        <DateValue {...props} />
      );
    }
    case "text":
    case "number": {
      return <TypedValue {...props} />;
    }
    default: {
      return null;
    }
  }
};
