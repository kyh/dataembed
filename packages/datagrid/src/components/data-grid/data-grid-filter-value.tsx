"use client";

import type { FilterCondition, RelativeDateUnit } from "@repo/contract/crm/filter-schema";
import {
  formatRelativeDate,
  isListOperator,
  isValuelessOperator,
  parseRelativeDate,
  RELATIVE_DATE_UNITS,
} from "@repo/contract/crm/filter-schema";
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
import { ItemSelect } from "@repo/ui/components/item-select";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "cn";

import {
  formatDateForDisplay,
  formatDateToString,
  parseLocalDate,
} from "../../lib/data-grid-values";
import type { FilterField } from "../../lib/filter-utils";
import { SelectOptionBadge } from "./select-option-badge";

const BOOLEAN_ITEMS = [
  { label: "True", value: "true" },
  { label: "False", value: "false" },
];
const RELATIVE_UNIT_ITEMS = RELATIVE_DATE_UNITS.map((unit) => ({ label: unit, value: unit }));

interface FilterValueProps {
  condition: FilterCondition;
  field: FilterField;
  inputId: string;
  /** A pick: sent at once. */
  onValueChange: (value: FilterCondition["value"]) => void;
  /** Typing: held until it pauses. */
  onValueInput: (value: FilterCondition["value"]) => void;
}

const getValueList = (value: FilterCondition["value"]): string[] =>
  Array.isArray(value) ? value : [value];

const getRangeValues = (value: FilterCondition["value"]): [string, string] => {
  const [start = "", end = ""] = getValueList(value);
  return [start, end];
};

/** Text and number values, uncontrolled so a render landing mid-typing can't move the caret. */
const TypedValue = ({ condition, field, inputId, onValueInput }: FilterValueProps) => {
  const type = field.variant === "number" ? "number" : "text";

  if (condition.operator === "isBetween") {
    const [min, max] = getRangeValues(condition.value);
    return (
      <div className="flex w-full items-center gap-2">
        <Input
          id={`${inputId}-min`}
          type={type}
          aria-label={`${field.label} from`}
          placeholder="From"
          defaultValue={min}
          className="h-8 min-w-20"
          onChange={(event) => onValueInput([event.target.value, max])}
        />
        <Input
          id={`${inputId}-max`}
          type={type}
          aria-label={`${field.label} to`}
          placeholder="To"
          defaultValue={max}
          className="h-8 min-w-20"
          onChange={(event) => onValueInput([min, event.target.value])}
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
      onChange={(event) => onValueInput(event.target.value)}
    />
  );
};

const BooleanValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => (
  <ItemSelect
    size="sm"
    alignItemWithTrigger={false}
    id={inputId}
    aria-label={`${field.label} value`}
    className="w-full"
    items={BOOLEAN_ITEMS}
    placeholder="Select value"
    value={Array.isArray(condition.value) ? null : condition.value || null}
    onValueChange={onValueChange}
  />
);

/** Options for select / multi-select fields: a single option for `is`, several for `is any of`. */
const OptionsValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const [open, setOpen] = React.useState(false);
  const isList = isListOperator(condition.operator);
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

/** The condition's value for an amount as typed: empty until it is a number. */
const relativeValue = (amount: string, unit: RelativeDateUnit) => {
  const value = amount.trim() === "" ? Number.NaN : Math.trunc(Number(amount));
  return Number.isFinite(value) ? formatRelativeDate(value, unit) : "";
};

/** `"<n> <unit>"` — negative amounts reach into the past (e.g. "-7 days"). */
const RelativeDateValue = ({
  condition,
  field,
  inputId,
  onValueChange,
  onValueInput,
}: FilterValueProps) => {
  const parsed = parseRelativeDate(getValueList(condition.value)[0] ?? "");
  const [unit, setUnit] = React.useState<RelativeDateUnit>(parsed?.unit ?? "days");
  const [amount, setAmount] = React.useState(parsed ? String(parsed.amount) : "");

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
          onValueInput(relativeValue(event.target.value, unit));
        }}
      />
      <ItemSelect
        size="sm"
        alignItemWithTrigger={false}
        aria-label="Unit"
        className="w-28"
        items={RELATIVE_UNIT_ITEMS}
        value={unit}
        onValueChange={(next) => {
          setUnit(next);
          onValueChange(relativeValue(amount, next));
        }}
      />
    </div>
  );
};

const DateValue = ({ condition, field, inputId, onValueChange }: FilterValueProps) => {
  const [open, setOpen] = React.useState(false);
  const isRange = condition.operator === "isBetween";
  const [start, end] = getRangeValues(condition.value);
  const startDate = parseLocalDate(start) ?? undefined;
  const endDate = parseLocalDate(end) ?? undefined;
  let label = formatDateForDisplay(start);
  // One open end filters too, from or up to the other: a bare date would read as that day alone.
  if (isRange && (start || end)) {
    label = `${label || "…"} – ${end ? formatDateForDisplay(end) : "…"}`;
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
  if (isValuelessOperator(condition.operator)) {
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
