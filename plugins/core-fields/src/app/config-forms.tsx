"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { DEFAULT_CURRENCY, DEFAULT_RATING_MAX } from "@repo/contract/crm/select-options";
import { useHost } from "@repo/plugin-sdk/app";
import type { FieldConfigFormProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { Field, FieldDescription, FieldLabel } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { DraftOption } from "./select-options-editor";
import { draftOptionsOf, SelectOptionsEditor, toSelectOptions } from "./select-options-editor";

/** A currency field's currency: an ISO 4217 code, kept upper case as it is typed. */
export const CurrencyConfig = ({ disabled, onChange, value }: FieldConfigFormProps) => {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Currency</FieldLabel>
      <Input
        id={id}
        className="w-28 uppercase"
        maxLength={3}
        value={value.currency ?? DEFAULT_CURRENCY}
        disabled={disabled}
        onChange={(event) =>
          onChange({ ...value, currency: event.target.value.trim().toUpperCase() })
        }
      />
      <FieldDescription>An ISO 4217 code: USD, EUR, GBP, JPY…</FieldDescription>
    </Field>
  );
};

/** A rating's highest score. */
export const RatingConfig = ({ disabled, onChange, value }: FieldConfigFormProps) => {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Highest rating</FieldLabel>
      <Input
        id={id}
        type="number"
        className="w-28"
        min={1}
        max={10}
        value={value.max ?? DEFAULT_RATING_MAX}
        disabled={disabled}
        onChange={(event) => onChange({ ...value, max: Number(event.target.value) })}
      />
    </Field>
  );
};

/**
 * A select's options: name, color, add and remove. The rows being edited live here (a new row
 * has no name yet); the config holds the options they make.
 */
export const SelectOptionsConfig = ({ disabled, onChange, value }: FieldConfigFormProps) => {
  const [drafts, setDrafts] = useState<DraftOption[]>(() => draftOptionsOf(value.options));
  return (
    <Field>
      <FieldLabel>Options</FieldLabel>
      <SelectOptionsEditor
        value={drafts}
        disabled={disabled}
        onChange={(next) => {
          setDrafts(next);
          onChange({ ...value, options: toSelectOptions(next) });
        }}
      />
    </Field>
  );
};

/**
 * The object a reference links to: one whose table dataembed manages (its foreign key is made
 * there). Chosen once, when the field is created.
 */
export const ReferenceTargetConfig = ({
  attribute,
  disabled,
  onChange,
  value,
}: FieldConfigFormProps) => {
  const id = useId();
  const { orpc } = useHost();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: {} }));
  const targets = (objects.data?.objects ?? []).filter(
    (candidate) => candidate.origin === "managed",
  );
  const targetId = value.reference?.targetObject ?? null;
  const current = targets.find(
    (candidate) => candidate.id === targetId || candidate.slug === targetId,
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>Links to</FieldLabel>
      <Select
        value={current?.id ?? null}
        onValueChange={(next) => {
          if (next !== null) {
            onChange({ ...value, reference: { targetObject: next } });
          }
        }}
        disabled={disabled || attribute !== null}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Choose an object">
            {current ? (
              <span className="flex items-center gap-2">
                <Icon name={current.icon} className="size-4" />
                {current.labelPlural}
              </span>
            ) : null}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {targets.map((target) => (
            <SelectItem key={target.id} value={target.id}>
              <Icon name={target.icon} className="size-4" />
              {target.labelPlural}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>
        {attribute
          ? "A reference's target can't change; create a new field to link elsewhere."
          : "Each record links to one record of that object. Linked records list it on their page."}
      </FieldDescription>
    </Field>
  );
};
