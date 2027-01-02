"use client";

import type { FilterCondition, RelativeDateUnit } from "@repo/contract/filter/filter-schema";
import {
  isListOperator,
  isValuelessOperator,
  parseRelativeDate,
  RELATIVE_DATE_UNITS,
} from "@repo/contract/filter/filter-schema";
import { Button } from "@repo/ui/components/button";
import { Calendar } from "@repo/ui/components/calendar";
import {
  Faceted,
  FacetedBadge,
  FacetedBadgeList,
  FacetedChevron,
  FacetedContent,
  FacetedEmpty,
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
import { CalendarIcon } from "lucide-react";
import * as React from "react";
import type { DateRange } from "react-day-picker";

import type { CellSelectOption } from "../../lib/data-grid-types.ts";
import {
  formatDateForDisplay,
  formatDateToString,
  parseLocalDate,
} from "../../lib/data-grid-values.ts";
import type { FilterField } from "../../lib/filter-utils.ts";
import { relativeDateAmountText, relativeDateValueOf } from "../../lib/filter-utils.ts";
import { SelectOptionBadge } from "./select-option-badge.tsx";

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

const getValueList = (value: FilterCondition["value"]) => (Array.isArray(value) ? value : [value]);

const getRangeValues = (value: FilterCondition["value"]) => {
  const [start = "", end = ""] = getValueList(value);

  return [start, end] satisfies [string, string];
};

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
          value={min}
          className="h-8 min-w-20"
          onChange={(event) => {
            onValueInput([event.target.value, max]);
          }}
        />
        <Input
          id={`${inputId}-max`}
          type={type}
          aria-label={`${field.label} to`}
          placeholder="To"
          value={max}
          className="h-8 min-w-20"
          onChange={(event) => {
            onValueInput([min, event.target.value]);
          }}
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
      placeholder="Enter a value…"
      value={getValueList(condition.value)[0] ?? ""}
      className="h-8"
      onChange={(event) => {
        onValueInput(event.target.value);
      }}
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
            variant="field"
            size="sm"
            className="w-full"
          />
        }
      >
        {selected.length === 0 ? (
          <span className="truncate text-muted-foreground">
            {isList ? "Select options…" : "Select option…"}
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
      <FacetedContent
        label={`${field.label} options`}
        className="w-56"
        items={options}
        itemToStringValue={({ label }) => label}
      >
        <FacetedInput aria-label={`Search ${field.label} options`} placeholder="Search options…" />
        <FacetedEmpty>No options found.</FacetedEmpty>
        <FacetedList>
          {(option: CellSelectOption) => (
            <FacetedItem
              key={option.value}
              value={option}
              checked={selected.includes(option.value)}
              onClick={() => {
                onSelect(option.value);
              }}
            >
              <SelectOptionBadge color={option.color}>{option.label}</SelectOptionBadge>
              <FacetedItemIndicator />
            </FacetedItem>
          )}
        </FacetedList>
      </FacetedContent>
    </Faceted>
  );
};

const RelativeDateValue = ({
  condition,
  field,
  inputId,
  onValueChange,
  onValueInput,
}: FilterValueProps) => {
  const value = getValueList(condition.value)[0] ?? "";
  const [draft, setDraft] = React.useState("");
  const [unitDraft, setUnitDraft] = React.useState<RelativeDateUnit>("days");
  const unit = parseRelativeDate(value)?.unit ?? unitDraft;
  const amount = relativeDateAmountText(value, draft, unit);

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
          setDraft(event.target.value);
          setUnitDraft(unit);
          onValueInput(relativeDateValueOf(event.target.value, unit));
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
          setUnitDraft(next);
          onValueChange(relativeDateValueOf(amount, next));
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

  if (isRange && (start || end)) {
    label = `${label || "…"} – ${end ? formatDateForDisplay(end) : "…"}`;
  }

  const onRangeSelect = (range: DateRange | undefined) => {
    onValueChange([
      range?.from ? formatDateToString(range.from) : "",
      range?.to ? formatDateToString(range.to) : "",
    ]);
  };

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
            variant="field"
            size="sm"
            className="w-full justify-start"
          />
        }
      >
        <CalendarIcon data-icon="inline-start" className={cn(!label && "text-muted-foreground")} />
        <span className={cn("truncate", !label && "text-muted-foreground")}>
          {label || (isRange ? "Pick dates" : "Pick a date")}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" padding="none" className="w-auto gap-0">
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

  if (condition.path !== undefined) {
    return <TypedValue {...props} />;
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
    case "number":
    case "none": {
      return <TypedValue {...props} />;
    }

    default: {
      return field.variant satisfies never;
    }
  }
};
