"use client";

import { useId } from "react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Icon } from "@repo/ui/components/icon";

import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { PanelOptionsFormProps } from "@repo/plugin-sdk/contributions/panels";

import { fieldsOption, fieldsToShow } from "./fields";
import type { FieldsOptions } from "./manifest";

/**
 * The Fields section's options: every visible field with a checkbox, the shown ones first in the
 * order they show, each movable up or down. At least one field stays shown; showing every field
 * in the object's order stores none, so fields added later show too.
 */
export const FieldsOptionsForm = ({
  context,
  onChange,
  options,
}: PanelOptionsFormProps<"record.aside" | "record.tabs", FieldsOptions>) => {
  const host = useHost();
  const id = useId();
  const shownFields = fieldsToShow(context.attributes, options.attributes);
  const shown = shownFields.map((attribute) => attribute.id);
  const rows = [
    ...shownFields,
    ...context.attributes.filter(
      (attribute) => isVisibleAttribute(attribute) && !shown.includes(attribute.id),
    ),
  ];
  const write = (ids: readonly string[]) =>
    onChange({ ...options, attributes: fieldsOption(context.attributes, ids) });
  const toggle = (attributeId: string, checked: boolean) =>
    write(
      checked ? [...shown, attributeId] : shown.filter((candidate) => candidate !== attributeId),
    );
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
        {rows.map((attribute) => {
          const at = shown.indexOf(attribute.id);
          const checkboxId = `${id}-${attribute.id}`;
          return (
            <li key={attribute.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={checkboxId}
                checked={at !== -1}
                // The section always shows a field: the last one stays.
                disabled={at !== -1 && shown.length === 1}
                onCheckedChange={(checked) => toggle(attribute.id, checked)}
              />
              <label htmlFor={checkboxId} className="flex min-w-0 flex-1 items-center gap-1.5">
                <Icon
                  name={host.fields.type(attribute.type)?.icon}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{attribute.label}</span>
              </label>
              {at === -1 ? null : (
                <span className="flex">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Move ${attribute.label} up`}
                    disabled={at === 0}
                    onClick={() => move(at, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Move ${attribute.label} down`}
                    disabled={at === shown.length - 1}
                    onClick={() => move(at, 1)}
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
