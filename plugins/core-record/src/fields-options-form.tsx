"use client";

import { isVisibleField } from "@repo/contract/field/field-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { PanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Icon } from "@repo/ui/components/icon";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useId } from "react";

import { fieldsOption, fieldsToShow } from "./fields.ts";
import type { FieldsOptions } from "./manifest.ts";

export const FieldsOptionsForm = ({
  context,
  onChange,
  options,
}: PanelOptionsFormProps<"record.side" | "record.tabs", FieldsOptions>) => {
  const host = useHost();
  const id = useId();
  const shownFields = fieldsToShow(context.fields, options.fields);
  const shown = shownFields.map((field) => field.id);

  const rows = [
    ...shownFields,
    ...context.fields.filter((field) => isVisibleField(field) && !shown.includes(field.id)),
  ];

  const write = (ids: readonly string[]) => {
    onChange({ ...options, fields: fieldsOption(context.fields, ids) });
  };

  const toggle = (fieldId: string, checked: boolean) => {
    write(checked ? [...shown, fieldId] : shown.filter((candidate) => candidate !== fieldId));
  };

  const move = (at: number, by: -1 | 1) => {
    const next = [...shown];
    const [moved] = next.splice(at, 1);

    if (moved !== undefined) {
      next.splice(at + by, 0, moved);
      write(next);
    }
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">Show in this section</legend>
      <ul className="flex flex-col gap-1">
        {rows.map((field) => {
          const at = shown.indexOf(field.id);
          const checkboxId = `${id}-${field.id}`;
          const onlyOneShown = at !== -1 && shown.length === 1;

          return (
            <li key={field.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={checkboxId}
                checked={at !== -1}
                disabled={onlyOneShown}
                onCheckedChange={(checked) => {
                  toggle(field.id, checked);
                }}
              />
              <label htmlFor={checkboxId} className="flex min-w-0 flex-1 items-center gap-1.5">
                <Icon
                  name={host.fields.type(field.type)?.icon}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{field.label}</span>
              </label>
              {at === -1 ? null : (
                <span className="flex">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Move ${field.label} up`}
                    disabled={at === 0}
                    onClick={() => {
                      move(at, -1);
                    }}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Move ${field.label} down`}
                    disabled={at === shown.length - 1}
                    onClick={() => {
                      move(at, 1);
                    }}
                  >
                    <ArrowDownIcon />
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
};
