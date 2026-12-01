"use client";

import { DEFAULT_CURRENCY, DEFAULT_RATING_MAX } from "@repo/contract/field/select-options";
import { ReadFallback, useHost } from "@repo/plugin-sdk/app";
import type { FieldConfigFormProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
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
import { Skeleton } from "@repo/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";

import { SelectOptionsEditor } from "./select-options-editor.tsx";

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
        onChange={(event) => {
          onChange({ ...value, currency: event.target.value.trim().toUpperCase() });
        }}
      />
      <FieldDescription>An ISO 4217 code: USD, EUR, GBP, JPY…</FieldDescription>
    </Field>
  );
};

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
        onChange={(event) => {
          onChange({ ...value, max: Number(event.target.value) });
        }}
      />
    </Field>
  );
};

export const SelectOptionsConfig = ({ disabled, onChange, value }: FieldConfigFormProps) => (
  <Field>
    <FieldLabel>Options</FieldLabel>
    <SelectOptionsEditor
      defaultValue={value.options ?? []}
      disabled={disabled}
      onChange={(options) => {
        onChange({ ...value, options });
      }}
    />
  </Field>
);

/** The object a reference links to: its column's foreign key says which, so it is only shown. */
export const ReferenceTargetConfig = ({
  field,
  disabled,
  onChange,
  value,
}: FieldConfigFormProps) => {
  const id = useId();
  const { orpc, slug } = useHost();

  const objects = readStateOf(
    useQuery(orpc.objects.list.queryOptions({ input: { workspace: slug } })),
  );

  const targets = objects.kind === "ready" ? objects.data.objects : [];
  const targetId = value.reference?.targetObject ?? null;

  const current = targets.find(
    (candidate) => candidate.id === targetId || candidate.slug === targetId,
  );

  return (
    <Field>
      <FieldLabel htmlFor={id}>Links to</FieldLabel>
      {objects.kind === "ready" ? (
        <Select
          value={current?.id ?? null}
          onValueChange={(next) => {
            if (next !== null) {
              onChange({ ...value, reference: { targetObject: next } });
            }
          }}
          disabled={disabled || field !== null}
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
      ) : (
        <ReadFallback read={objects} loading={<Skeleton className="h-9 w-full" />} />
      )}
      <FieldDescription>
        {field
          ? "A reference follows its column's foreign key: change that in the database."
          : "Each record links to one record of that object. Linked records list it on their page."}
      </FieldDescription>
    </Field>
  );
};
