"use client";

import { useRef } from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Input } from "@repo/ui/components/input";

import type { SelectOption, SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import { selectOptionColorSchema } from "@repo/contract/crm/attribute-schema";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";

const COLORS = selectOptionColorSchema.options;

/** New options cycle through these, starting with the most distinct colors. */
const NEW_OPTION_COLORS: readonly SelectOptionColor[] = [
  "blue",
  "green",
  "amber",
  "purple",
  "pink",
  "teal",
  "orange",
  "red",
  "indigo",
  "gray",
];

const Swatch = ({ color }: { color: SelectOptionColor }) => (
  <SelectOptionBadge color={color} className="size-4 rounded-full p-0" aria-hidden />
);

/** An option being edited. `locked` options keep their stored value (only label/color change). */
export interface DraftOption {
  color: SelectOptionColor;
  key: string;
  label: string;
  locked: boolean;
  value: string;
}

export const draftOptionsOf = (options: SelectOption[] | undefined): DraftOption[] =>
  (options ?? []).map((option) => ({ ...option, key: option.value, locked: true }));

/** New options store their label as their value; existing ones keep the value they have. */
export const toSelectOptions = (drafts: DraftOption[]): SelectOption[] =>
  drafts
    .filter((draft) => draft.label.trim() !== "")
    .map((draft) => ({
      color: draft.color,
      label: draft.label.trim(),
      value: draft.locked ? draft.value : draft.label.trim(),
    }));

/** The first problem with the options, or null. */
export const optionsError = (drafts: DraftOption[]): string | null => {
  const values = toSelectOptions(drafts).map((option) => option.value);
  return new Set(values).size === values.length ? null : "Each option needs a different name.";
};

const nextColor = (count: number): SelectOptionColor =>
  NEW_OPTION_COLORS[count % NEW_OPTION_COLORS.length] ?? "gray";

interface SelectOptionsEditorProps {
  disabled?: boolean;
  onChange: (next: DraftOption[]) => void;
  value: DraftOption[];
}

/** Edits a select field's options: name, color, add and remove. */
export const SelectOptionsEditor = ({ disabled, onChange, value }: SelectOptionsEditorProps) => {
  const counter = useRef(0);

  const patch = (key: string, change: Partial<DraftOption>) =>
    onChange(value.map((draft) => (draft.key === key ? { ...draft, ...change } : draft)));

  const add = () => {
    counter.current += 1;
    onChange([
      ...value,
      {
        color: nextColor(value.length),
        key: `new-${counter.current}`,
        label: "",
        locked: false,
        value: "",
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {value.map((draft) => (
        <div key={draft.key} className="flex items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={disabled}
              aria-label={`Color of ${draft.label || "option"}`}
              className="flex size-8 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Swatch color={draft.color} />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-40">
              <DropdownMenuRadioGroup
                value={draft.color}
                onValueChange={(color) => {
                  const parsed = selectOptionColorSchema.safeParse(color);
                  if (parsed.success) {
                    patch(draft.key, { color: parsed.data });
                  }
                }}
              >
                {COLORS.map((color) => (
                  <DropdownMenuRadioItem key={color} value={color}>
                    <Swatch color={color} />
                    <span className="capitalize">{color}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Input
            className="h-8"
            value={draft.label}
            placeholder="Option name"
            maxLength={80}
            disabled={disabled}
            aria-label="Option name"
            autoFocus={!draft.locked && draft.label === ""}
            onChange={(event) => patch(draft.key, { label: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={`Remove ${draft.label || "option"}`}
            onClick={() => onChange(value.filter((candidate) => candidate.key !== draft.key))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={disabled}
        onClick={add}
      >
        <PlusIcon />
        Add option
      </Button>
    </div>
  );
};
