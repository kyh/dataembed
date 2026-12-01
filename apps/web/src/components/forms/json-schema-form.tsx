"use client";

import { eligibleFields } from "@repo/contract/field/field-ref";
import type { Field } from "@repo/contract/field/field-schema";
import { changedEntries } from "@repo/contract/layer/layers";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Field as FormField,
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
import { revalidateLogic, useSelector } from "@tanstack/react-form";
import { useId, useMemo } from "react";

import type { FormValues, SchemaFormItem } from "./json-schema.ts";
import {
  initialValuesOf,
  itemProblems,
  parseObjectSchema,
  submittableValues,
  zodOfJsonSchema,
} from "./json-schema.ts";

interface FieldControlProps {
  fields: readonly Field[];
  disabled: boolean;
  item: Extract<SchemaFormItem, { kind: "field" }>;
}

const FieldChecklistControl = ({ fields, disabled, item }: FieldControlProps) => {
  const id = useId();
  const bound = useFieldContext<string[]>();
  const chosen = bound.state.value;
  const invalid = showsError(bound.state.meta);
  const eligible = eligibleFields(item.types, fields);

  return (
    <FieldSet data-invalid={invalid}>
      <FieldLegend variant="label">{item.label}</FieldLegend>
      {eligible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fields to choose from.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {eligible.map((field) => (
            <FormField key={field.id} orientation="horizontal">
              <Checkbox
                id={`${id}-${field.id}`}
                checked={chosen.includes(field.id)}
                disabled={disabled}
                onCheckedChange={(checked) => {
                  bound.handleChange(
                    checked
                      ? [...chosen, field.id]
                      : chosen.filter((chosenId) => chosenId !== field.id),
                  );
                  bound.handleBlur();
                }}
              />
              <FieldLabel htmlFor={`${id}-${field.id}`} className="font-normal">
                {field.label}
              </FieldLabel>
            </FormField>
          ))}
        </div>
      )}
      {item.description !== null && item.description !== "" ? (
        <FieldDescription>{item.description}</FieldDescription>
      ) : null}
      {invalid ? <FieldError errors={toFieldErrors(bound.state.meta.errors)} /> : null}
    </FieldSet>
  );
};

const FieldSelectControl = ({ fields, disabled, item }: FieldControlProps) => {
  const bound = useFieldContext<string | null>();
  const eligible = eligibleFields(item.types, fields);
  const selected = eligible.find((field) => field.id === bound.state.value) ?? null;

  return (
    <BoundField
      label={item.label}
      description={item.description ?? undefined}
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
            {item.required ? null : <SelectItem value={null}>None</SelectItem>}
            {eligible.map((field) => (
              <SelectItem key={field.id} value={field.id}>
                {field.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
};

interface SchemaFormItemControlProps {
  fields: readonly Field[];
  disabled: boolean;
  item: SchemaFormItem;
}

/** A schema form item's control, inside the `form.AppField` that holds its value. */
export const SchemaFormItemControl = ({ fields, disabled, item }: SchemaFormItemControlProps) => {
  const description = item.description ?? undefined;
  const placeholder = item.placeholder ?? undefined;

  switch (item.kind) {
    case "field": {
      return item.many ? (
        <FieldChecklistControl fields={fields} disabled={disabled} item={item} />
      ) : (
        <FieldSelectControl fields={fields} disabled={disabled} item={item} />
      );
    }

    case "boolean": {
      return <CheckboxField label={item.label} description={description} disabled={disabled} />;
    }

    case "enum": {
      return (
        <SelectField
          label={item.label}
          description={description}
          disabled={disabled}
          placeholder={placeholder ?? "Choose…"}
          options={item.options.map((option) => ({
            label: String(option),
            value: String(option),
          }))}
        />
      );
    }

    case "number": {
      return (
        <NumberField
          label={item.label}
          description={description}
          className="[&_input]:w-40"
          inputMode={item.integer ? "numeric" : "decimal"}
          min={item.minimum ?? undefined}
          max={item.maximum ?? undefined}
          step={item.integer ? 1 : "any"}
          placeholder={placeholder}
          disabled={disabled}
        />
      );
    }

    case "text": {
      const props = {
        description,
        disabled,
        label: item.label,
        maxLength: item.maxLength ?? undefined,
        placeholder,
      };

      return item.multiline ? (
        <TextareaField {...props} textareaClassName="min-h-24" />
      ) : (
        <TextField {...props} />
      );
    }

    default: {
      return item satisfies never;
    }
  }
};

interface JsonSchemaFormProps {
  fields?: readonly Field[];
  /** Shown beside the button, for a caller that turned its toast off. */
  error?: string | null;
  onCancel?: () => void;
  onSubmit: (values: JsonObject) => void;
  readOnly?: boolean;
  schema: JsonObject;
  submitLabel: string;
  submitting?: boolean;
  /**
   * Given, only what changed is submitted, and a cleared value submits null to reset it; else the
   * schema's defaults and every value, a cleared one left to the server's default.
   */
  values?: JsonObject;
}

const NO_FIELDS: readonly Field[] = [];

export const JsonSchemaForm = ({
  fields = NO_FIELDS,
  error,
  onCancel,
  onSubmit,
  readOnly = false,
  schema,
  submitLabel,
  submitting = false,
  values: stored,
}: JsonSchemaFormProps) => {
  const { items, unsupported } = useMemo(() => parseObjectSchema(schema), [schema]);
  const validator = useMemo(() => zodOfJsonSchema(schema), [schema]);
  const initial = useMemo(() => initialValuesOf(items, stored), [items, stored]);
  const blank = stored === undefined ? "omit" : "reset";

  const unchanged = useMemo(
    () => submittableValues(items, initial, blank),
    [blank, items, initial],
  );

  const changesOf = (values: FormValues) => {
    const submitted = submittableValues(items, values, blank);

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
        const problems = itemProblems(validator, items, value);

        return Object.keys(problems).length > 0 ? { fields: problems } : undefined;
      },
    },
  });

  const dirty = useSelector(form.store, (state) => isDirty(state.values));

  const refused = useSelector(
    form.store,
    (state) => state.submissionAttempts > 0 && !state.canSubmit,
  );

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      noValidate
    >
      {items.length > 0 ? (
        <FieldGroup className="gap-4">
          {items.map((item) => (
            <form.AppField key={item.key} name={item.key}>
              {() => (
                <SchemaFormItemControl
                  fields={fields}
                  disabled={submitting || readOnly}
                  item={item}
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
          {error !== undefined && error !== null && error !== "" ? (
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
              onClick={() => {
                form.reset();
              }}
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
