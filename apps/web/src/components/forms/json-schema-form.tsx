"use client";

import { useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Textarea } from "@repo/ui/components/textarea";
import { z } from "zod";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";

import type { SchemaField } from "./json-schema";
import { defaultValuesOf, fieldError, parseObjectSchema, submittableValues } from "./json-schema";

const textValue = (value: JsonValue | undefined): string => {
  const parsed = z.union([z.string(), z.number()]).safeParse(value);
  return parsed.success ? String(parsed.data) : "";
};

interface SchemaFieldInputProps {
  disabled: boolean;
  error: string | null;
  field: SchemaField;
  onChange: (value: JsonValue) => void;
  value: JsonValue | undefined;
}

const SchemaFieldInput = ({ disabled, error, field, onChange, value }: SchemaFieldInputProps) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
  const description = field.description ? (
    <FieldDescription id={describedBy}>{field.description}</FieldDescription>
  ) : null;
  const errorNode = error ? <FieldError>{error}</FieldError> : null;

  if (field.kind === "boolean") {
    return (
      <Field orientation="horizontal" data-invalid={error !== null}>
        <Checkbox
          id={id}
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked)}
          aria-describedby={describedBy}
        />
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
          {description}
        </div>
      </Field>
    );
  }

  if (field.kind === "enum") {
    const selected = field.options.find((option) => String(option) === textValue(value));
    return (
      <Field data-invalid={error !== null}>
        <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
        <Select
          value={selected === undefined ? null : String(selected)}
          onValueChange={(next) => {
            const option = field.options.find((candidate) => String(candidate) === next);
            if (option !== undefined) {
              onChange(option);
            }
          }}
          disabled={disabled}
        >
          <SelectTrigger id={id} className="w-full" aria-describedby={describedBy}>
            <SelectValue placeholder="Choose…" />
          </SelectTrigger>
          <SelectContent>
            {field.options.map((option) => (
              <SelectItem key={String(option)} value={String(option)}>
                {String(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {description}
        {errorNode}
      </Field>
    );
  }

  if (field.kind === "number") {
    return (
      <Field data-invalid={error !== null}>
        <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
        <Input
          id={id}
          type="number"
          inputMode={field.integer ? "numeric" : "decimal"}
          className="w-40"
          value={textValue(value)}
          min={field.minimum ?? undefined}
          max={field.maximum ?? undefined}
          step={field.integer ? 1 : "any"}
          disabled={disabled}
          aria-invalid={error !== null}
          aria-describedby={describedBy}
          onChange={(event) => {
            const text = event.target.value;
            onChange(text.trim() === "" ? null : Number(text));
          }}
        />
        {description}
        {errorNode}
      </Field>
    );
  }

  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      {field.multiline ? (
        <Textarea
          id={id}
          className="min-h-24"
          value={textValue(value)}
          maxLength={field.maxLength ?? undefined}
          disabled={disabled}
          aria-invalid={error !== null}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          value={textValue(value)}
          maxLength={field.maxLength ?? undefined}
          disabled={disabled}
          aria-invalid={error !== null}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {description}
      {errorNode}
    </Field>
  );
};

interface SchemaFieldsProps {
  disabled?: boolean;
  /** Show validation messages (after a submit attempt). */
  showErrors?: boolean;
  fields: SchemaField[];
  onChange: (next: JsonObject) => void;
  values: JsonObject;
}

/** Controlled inputs for parsed schema fields; use it to embed schema fields in another form. */
export const SchemaFields = ({
  disabled = false,
  fields,
  onChange,
  showErrors = false,
  values,
}: SchemaFieldsProps) => (
  <FieldGroup className="gap-4">
    {fields.map((field) => (
      <SchemaFieldInput
        key={field.key}
        field={field}
        value={values[field.key]}
        disabled={disabled}
        error={showErrors ? fieldError(field, values[field.key]) : null}
        onChange={(value) => onChange({ ...values, [field.key]: value })}
      />
    ))}
  </FieldGroup>
);

interface JsonSchemaFormProps {
  onCancel: () => void;
  onSubmit: (values: JsonObject) => void;
  /** A JSON Schema object (e.g. a plugin action's `input`). */
  schema: JsonObject;
  submitLabel: string;
  submitting: boolean;
}

/**
 * A form generated from a JSON Schema: string (textarea when longer than 200 characters),
 * number/integer, boolean and enum properties, validated before submit. Used for plugin actions
 * without a custom form.
 */
export const JsonSchemaForm = ({
  onCancel,
  onSubmit,
  schema,
  submitLabel,
  submitting,
}: JsonSchemaFormProps) => {
  const { fields, unsupported } = useMemo(() => parseObjectSchema(schema), [schema]);
  const [values, setValues] = useState<JsonObject>(() => defaultValuesOf(schema, fields));
  const [attempted, setAttempted] = useState(false);
  const valid = fields.every((field) => fieldError(field, values[field.key]) === null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (valid && !submitting) {
      onSubmit(submittableValues(fields, values));
    }
  };

  return (
    <form className="flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
      {fields.length > 0 ? (
        <SchemaFields
          fields={fields}
          values={values}
          onChange={setValues}
          disabled={submitting}
          showErrors={attempted}
        />
      ) : null}
      {unsupported.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Not editable here (defaults apply): {unsupported.join(", ")}.
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={submitting} disabled={attempted && !valid}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
};
