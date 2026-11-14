"use client";

import { useId, useMemo } from "react";
import { revalidateLogic, useStore } from "@tanstack/react-form";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@repo/ui/components/field";
import { BoundField, showsError } from "@repo/ui/components/form/bound-field";
import { CheckboxField } from "@repo/ui/components/form/checkbox-field";
import { NumberField } from "@repo/ui/components/form/number-field";
import { SelectField } from "@repo/ui/components/form/select-field";
import { TextField } from "@repo/ui/components/form/text-field";
import { TextareaField } from "@repo/ui/components/form/textarea-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useAppForm } from "@repo/ui/lib/form";
import { useFieldContext } from "@repo/ui/lib/form-context";

import { eligibleAttributes } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { changedEntries } from "@repo/contract/layer/layers";

import type { BlankValues, FormValues, SchemaField } from "./json-schema";
import {
  fieldProblems,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
  zodOfJsonSchema,
} from "./json-schema";

interface AttributeFieldProps {
  attributes: readonly Attribute[];
  disabled: boolean;
  field: Extract<SchemaField, { kind: "attribute" }>;
}

const AttributeChecklistField = ({ attributes, disabled, field }: AttributeFieldProps) => {
  const id = useId();
  const bound = useFieldContext<string[]>();
  const chosen = bound.state.value;
  const invalid = showsError(bound.state.meta);
  const eligible = eligibleAttributes(field.types, attributes);
  return (
    <FieldSet data-invalid={invalid}>
      <FieldLegend variant="label">{field.label}</FieldLegend>
      {eligible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fields to choose from.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {eligible.map((attribute) => (
            <Field key={attribute.id} orientation="horizontal">
              <Checkbox
                id={`${id}-${attribute.id}`}
                checked={chosen.includes(attribute.id)}
                disabled={disabled}
                onCheckedChange={(checked) => {
                  bound.handleChange(
                    checked
                      ? [...chosen, attribute.id]
                      : chosen.filter((chosenId) => chosenId !== attribute.id),
                  );
                  bound.handleBlur();
                }}
              />
              <FieldLabel htmlFor={`${id}-${attribute.id}`} className="font-normal">
                {attribute.label}
              </FieldLabel>
            </Field>
          ))}
        </div>
      )}
      {field.description ? <FieldDescription>{field.description}</FieldDescription> : null}
      {invalid ? <FieldError errors={toFieldErrors(bound.state.meta.errors)} /> : null}
    </FieldSet>
  );
};

const AttributeSelectField = ({ attributes, disabled, field }: AttributeFieldProps) => {
  const bound = useFieldContext<string | null>();
  const eligible = eligibleAttributes(field.types, attributes);
  const selected = eligible.find((attribute) => attribute.id === bound.state.value) ?? null;
  return (
    <BoundField
      label={field.label}
      description={field.description ?? undefined}
      render={(control) => (
        <Select
          value={selected?.id ?? null}
          disabled={disabled}
          onValueChange={(next) => {
            bound.handleChange(next ?? null);
            bound.handleBlur();
          }}
        >
          <SelectTrigger {...control} className="w-full">
            <SelectValue placeholder="Choose a field…">{selected?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {field.required ? null : <SelectItem value={null}>None</SelectItem>}
            {eligible.map((attribute) => (
              <SelectItem key={attribute.id} value={attribute.id}>
                {attribute.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
};

interface SchemaFieldInputProps {
  attributes: readonly Attribute[];
  disabled: boolean;
  field: SchemaField;
}

/** A schema field's control, inside the `form.AppField` that holds its value. */
export const SchemaFieldInput = ({ attributes, disabled, field }: SchemaFieldInputProps) => {
  const description = field.description ?? undefined;
  const placeholder = field.placeholder ?? undefined;
  switch (field.kind) {
    case "attribute": {
      return field.many ? (
        <AttributeChecklistField attributes={attributes} disabled={disabled} field={field} />
      ) : (
        <AttributeSelectField attributes={attributes} disabled={disabled} field={field} />
      );
    }
    case "boolean": {
      return <CheckboxField label={field.label} description={description} disabled={disabled} />;
    }
    case "enum": {
      return (
        <SelectField
          label={field.label}
          description={description}
          disabled={disabled}
          placeholder={placeholder ?? "Choose…"}
          options={field.options.map((option) => ({
            label: String(option),
            value: String(option),
          }))}
        />
      );
    }
    case "number": {
      return (
        <NumberField
          label={field.label}
          description={description}
          className="[&_input]:w-40"
          inputMode={field.integer ? "numeric" : "decimal"}
          min={field.minimum ?? undefined}
          max={field.maximum ?? undefined}
          step={field.integer ? 1 : "any"}
          placeholder={placeholder}
          disabled={disabled}
        />
      );
    }
    case "text": {
      const props = {
        description,
        disabled,
        label: field.label,
        maxLength: field.maxLength ?? undefined,
        placeholder,
      };
      return field.multiline ? (
        <TextareaField {...props} textareaClassName="min-h-24" />
      ) : (
        <TextField {...props} />
      );
    }
    default: {
      return field satisfies never;
    }
  }
};

interface JsonSchemaFormProps {
  attributes?: readonly Attribute[];
  /** What a cleared field submits (`json-schema.ts`); `omit` by default. */
  blank?: BlankValues;
  /** Shown beside the button, for a caller that turned its toast off. */
  error?: string | null;
  onCancel?: () => void;
  onSubmit: (values: JsonObject) => void;
  readOnly?: boolean;
  schema: JsonObject;
  submitLabel: string;
  submitting?: boolean;
  /** Given, only what changed is submitted; else the schema's defaults and every value. */
  values?: JsonObject;
}

const NO_ATTRIBUTES: readonly Attribute[] = [];

export const JsonSchemaForm = ({
  attributes = NO_ATTRIBUTES,
  blank = "omit",
  error,
  onCancel,
  onSubmit,
  readOnly = false,
  schema,
  submitLabel,
  submitting = false,
  values: stored,
}: JsonSchemaFormProps) => {
  const { fields, unsupported } = useMemo(() => parseObjectSchema(schema), [schema]);
  const validator = useMemo(() => zodOfJsonSchema(schema), [schema]);
  const initial = useMemo(() => initialValuesOf(fields, stored), [fields, stored]);
  // What the stored values would submit as they are: a blank that stays blank isn't a change.
  const unchanged = useMemo(
    () => submittableValues(fields, initial, blank),
    [blank, fields, initial],
  );
  const changesOf = (values: FormValues) => {
    const submitted = submittableValues(fields, values, blank);
    return stored === undefined ? submitted : changedEntries(submitted, unchanged);
  };
  const isDirty = (values: FormValues) =>
    stored === undefined || Object.keys(changesOf(values)).length > 0;

  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) => {
      if (isDirty(value) && !submitting && !readOnly) {
        onSubmit(changesOf(value));
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => {
        const problems = fieldProblems(validator, fields, value);
        return Object.keys(problems).length > 0 ? { fields: problems } : undefined;
      },
    },
  });
  const dirty = useStore(form.store, (state) => isDirty(state.values));
  const refused = useStore(form.store, (state) => state.submissionAttempts > 0 && !state.canSubmit);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      noValidate
    >
      {fields.length > 0 ? (
        <FieldGroup className="gap-4">
          {fields.map((field) => (
            <form.AppField key={field.key} name={field.key}>
              {() => (
                <SchemaFieldInput
                  attributes={attributes}
                  disabled={submitting || readOnly}
                  field={field}
                />
              )}
            </form.AppField>
          ))}
        </FieldGroup>
      ) : null}
      {unsupported.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Not editable here (defaults apply): {unsupported.join(", ")}.
        </p>
      ) : null}
      {readOnly ? null : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {error ? (
            <p role="alert" className="mr-auto text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
              Cancel
            </Button>
          ) : null}
          {stored === undefined ? null : (
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || submitting}
              onClick={() => form.reset()}
            >
              Discard
            </Button>
          )}
          <Button type="submit" loading={submitting} disabled={!dirty || refused}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
};
