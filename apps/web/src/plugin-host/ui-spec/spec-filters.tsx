"use client";

import type { PeriodPreset, PeriodRange } from "@repo/contract/plugin/spec-filters";
import {
  calendarDateOf,
  dateRangeOf,
  isDateRange,
  periodLabelOf,
} from "@repo/contract/plugin/spec-filters";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { Button } from "@repo/ui/components/button";
import { Calendar } from "@repo/ui/components/calendar";
import { Label } from "@repo/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Switch } from "@repo/ui/components/switch";
import { cn } from "cn";
import { CalendarIcon } from "lucide-react";
import { use, useId, useState } from "react";

import { SpecFilterSetContext, useSpecScope } from "./use-spec-data.ts";

const DEFAULT_PRESETS: readonly PeriodPreset[] = ["7d", "30d", "90d", "12m"];

const dayOf = (text: string) => new Date(`${text}T00:00:00`);

const CustomRange = ({
  range,
  onPick,
}: {
  range: PeriodRange;
  onPick: (range: PeriodRange) => void;
}) => {
  const [open, setOpen] = useState(false);
  const chosen = isDateRange(range) ? range : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={chosen === null ? "Pick dates" : `Dates: ${periodLabelOf(chosen)}`}
            variant={chosen === null ? "ghost" : "outline"}
            size="sm"
          />
        }
      >
        <CalendarIcon />
        {chosen === null ? null : <span className="tabular-nums">{periodLabelOf(chosen)}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        <Calendar
          autoFocus
          captionLayout="dropdown"
          mode="range"
          numberOfMonths={2}
          selected={
            chosen === null ? undefined : { from: dayOf(chosen.from), to: dayOf(chosen.to) }
          }
          onSelect={(picked) => {
            const picks =
              picked?.from === undefined || picked.to === undefined
                ? null
                : dateRangeOf(calendarDateOf(picked.from), calendarDateOf(picked.to));

            if (picks !== null && picked?.from?.getTime() !== picked?.to?.getTime()) {
              onPick(picks);
              setOpen(false);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
};

/** The period every binding reading this filter's dates follows, and whether to compare it. */
export const PeriodFilter = ({ node }: { node: UiNodeOf<"periodFilter"> }) => {
  const { values } = useSpecScope().filters;
  const setFilter = use(SpecFilterSetContext);
  const compareId = useId();
  const value = values.get(node.name);

  if (value?.kind !== "period") {
    return null;
  }

  const presets = node.presets ?? DEFAULT_PRESETS;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {node.label === undefined ? null : (
        <span className="text-sm text-muted-foreground">{node.label}</span>
      )}
      <Select
        value={isDateRange(value.range) ? null : value.range}
        onValueChange={(next) => {
          const preset = presets.find((candidate) => candidate === next);

          if (preset !== undefined) {
            setFilter?.(node.name, { ...value, range: preset });
          }
        }}
      >
        <SelectTrigger size="sm" aria-label={node.label ?? "Period"}>
          <SelectValue placeholder="Custom">
            {isDateRange(value.range) ? "Custom" : periodLabelOf(value.range)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {presets.map((preset) => (
            <SelectItem key={preset} value={preset}>
              {periodLabelOf(preset)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {node.custom === false ? null : (
        <CustomRange
          range={value.range}
          onPick={(range) => {
            setFilter?.(node.name, { ...value, range });
          }}
        />
      )}
      {node.compare === false ? null : (
        <div className="flex items-center gap-1.5">
          <Switch
            id={compareId}
            checked={value.compare}
            onCheckedChange={(compare) => {
              setFilter?.(node.name, { ...value, compare });
            }}
          />
          <Label htmlFor={compareId} className="text-sm font-normal text-muted-foreground">
            Compare
          </Label>
        </div>
      )}
    </div>
  );
};

const isChoiceList = (choice: string | readonly string[]): choice is readonly string[] =>
  Array.isArray(choice);

const chosenOf = (value: string | readonly string[] | null) => {
  if (value === null) {
    return [];
  }

  return isChoiceList(value) ? value : [value];
};

/** A choice every binding reading this filter follows: a menu, or chips for a few options. */
export const SelectFilter = ({ node }: { node: UiNodeOf<"selectFilter"> }) => {
  const { values } = useSpecScope().filters;
  const setFilter = use(SpecFilterSetContext);
  const value = values.get(node.name);

  if (value?.kind !== "select") {
    return null;
  }

  const chosen = chosenOf(value.value);
  const multiple = node.multiple === true;

  const pick = (next: readonly string[]) => {
    setFilter?.(node.name, {
      kind: "select",
      value: multiple ? next : (next[0] ?? null),
    });
  };

  if (node.style === "chips") {
    return (
      <fieldset
        aria-label={node.label}
        className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
      >
        <span className="me-1 text-sm text-muted-foreground">{node.label}</span>
        <ChipButton
          pressed={chosen.length === 0}
          onClick={() => {
            pick([]);
          }}
        >
          All
        </ChipButton>
        {node.options.map((option) => {
          const pressed = chosen.includes(option.value);

          return (
            <ChipButton
              key={option.value}
              pressed={pressed}
              onClick={() => {
                if (!multiple) {
                  pick(pressed ? [] : [option.value]);

                  return;
                }

                pick(
                  pressed
                    ? chosen.filter((entry) => entry !== option.value)
                    : [...chosen, option.value],
                );
              }}
            >
              {option.label}
            </ChipButton>
          );
        })}
      </fieldset>
    );
  }

  const labels = node.options
    .filter((option) => chosen.includes(option.value))
    .map((option) => option.label);

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-muted-foreground">{node.label}</span>
      {multiple ? (
        <Select
          multiple
          value={[...chosen]}
          onValueChange={(next) => {
            pick(next);
          }}
        >
          <SelectTrigger size="sm" aria-label={node.label}>
            <SelectValue placeholder="All">
              {labels.length === 0 ? "All" : labels.join(", ")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {node.options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Select
          value={chosen[0] ?? null}
          onValueChange={(next) => {
            pick(next === null ? [] : [next]);
          }}
        >
          <SelectTrigger size="sm" aria-label={node.label}>
            <SelectValue placeholder="All">{labels[0] ?? "All"}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={null}>All</SelectItem>
            {node.options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
};

const ChipButton = ({
  children,
  onClick,
  pressed,
}: {
  children: string;
  onClick: () => void;
  pressed: boolean;
}) => (
  <button
    type="button"
    aria-pressed={pressed}
    onClick={onClick}
    className={cn(
      "h-7 rounded-full border px-2.5 text-xs transition-colors",
      pressed
        ? "border-primary bg-primary text-primary-foreground"
        : "bg-field text-foreground hover:bg-fill-hover",
    )}
  >
    {children}
  </button>
);
