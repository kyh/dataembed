"use client";

import type { SelectOption, SelectOptionColor } from "@repo/contract/field/field-schema";
import { newOptionColor, selectOptionColorSchema } from "@repo/contract/field/field-schema";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Input } from "@repo/ui/components/input";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

const COLORS = selectOptionColorSchema.options;

const Swatch = ({ color }: { color: SelectOptionColor }) => (
  <SelectOptionBadge color={color} className="size-4 rounded-full p-0" aria-hidden />
);

interface DraftOption {
  color: SelectOptionColor;
  key: string;
  label: string;
  stored: string | null;
}

const draftsOf: (options: readonly SelectOption[]) => DraftOption[] = (
  options: readonly SelectOption[],
) => options.map(({ color, label, value }) => ({ color, key: value, label, stored: value }));

const optionsOf: (drafts: readonly DraftOption[]) => SelectOption[] = (
  drafts: readonly DraftOption[],
) =>
  drafts.flatMap(({ color, label, stored }) => {
    const name = label.trim();

    return name === "" ? [] : [{ color, label: name, value: stored ?? name }];
  });

interface SelectOptionsEditorProps {
  defaultValue: readonly SelectOption[];
  disabled?: boolean;
  onChange: (next: SelectOption[]) => void;
}

/** The rows live here: a new row has no name yet, so no option holds it. */
export const SelectOptionsEditor = ({
  defaultValue,
  disabled,
  onChange,
}: SelectOptionsEditorProps) => {
  const [drafts, setDrafts] = useState(() => draftsOf(defaultValue));
  const counter = useRef(0);

  const change = (next: DraftOption[]) => {
    setDrafts(next);
    onChange(optionsOf(next));
  };

  const patch = (key: string, edit: Partial<Pick<DraftOption, "color" | "label">>) => {
    change(drafts.map((draft) => (draft.key === key ? { ...draft, ...edit } : draft)));
  };

  const add = () => {
    counter.current += 1;
    change([
      ...drafts,
      {
        color: newOptionColor(drafts.length),
        key: `new-${counter.current}`,
        label: "",
        stored: null,
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {drafts.map((draft) => (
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
            autoFocus={draft.stored === null && draft.label === ""}
            onChange={(event) => {
              patch(draft.key, { label: event.target.value });
            }}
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
            onClick={() => {
              change(drafts.filter((candidate) => candidate.key !== draft.key));
            }}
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
