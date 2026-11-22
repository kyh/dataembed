"use client";

import { useId, useMemo } from "react";
import { revalidateLogic, useStore } from "@tanstack/react-form";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Field as FormField,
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

import type { FormValues, SchemaFormItem } from "./json-schema";
import {
  itemProblems,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
  zodOfJsonSchema,
} from "./json-schema";

interface AttributeControlProps {
  attributes: readonly Attribute[];
  disabled: boolean;
  item: Extract<SchemaFormItem, { kind: "attribute" }>;
}

const AttributeChecklistControl = ({ attributes, disabled, item }: AttributeControlProps) => {
  const id = useId();
  const bound = useFieldContext<string[]>();
  const chosen = bound.state.value;
  const invalid = showsError(bound.state.meta);
  const eligible = eligibleAttributes(item.types, attributes);

  return (
    <FieldSet data-invalid={invalid}>
      <FieldLegend variant="label">{item.label}</FieldLegend>
      {eligible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fields to choose from.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {eligible.map((attribute) => (
            <FormField key={attribute.id} orientation="horizontal">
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
            </FormField>
          ))}
        </div>
      )}
      {item.description ? <FieldDescription>{item.description}</FieldDescription> : null}
      {invalid ? <FieldError errors={toFieldErrors(bound.state.meta.errors)} /> : null}
    </FieldSet>
  );
};

const AttributeSelectControl = ({ attributes, disabled, item }: AttributeControlProps) => {
  const bound = useFieldContext<string | null>();
  const eligible = eligibleAttributes(item.types, attributes);
  const selected = eligible.find((attribute) => attribute.id === bound.state.value) ?? null;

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

interface SchemaFormItemControlProps {
  attributes: readonly Attribute[];
  disabled: boolean;
  item: SchemaFormItem;
}

/** A schema form item's control, inside the `form.AppField` that holds its value. */
export const SchemaFormItemControl = ({
  attributes,
  disabled,
  item,
}: SchemaFormItemControlProps) => {
  const description = item.description ?? undefined;
  const placeholder = item.placeholder ?? undefined;

  switch (item.kind) {
    case "attribute": {
      return item.many ? (
        <AttributeChecklistControl attributes={attributes} disabled={disabled} item={item} />
      ) : (
        <AttributeSelectControl attributes={attributes} disabled={disabled} item={item} />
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
  attributes?: readonly Attribute[];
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

const NO_ATTRIBUTES: readonly Attribute[] = [];

export const JsonSchemaForm = ({
  attributes = NO_ATTRIBUTES,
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
      {items.length > 0 ? (
        <FieldGroup className="gap-4">
          {items.map((item) => (
            <form.AppField key={item.key} name={item.key}>
              {() => (
                <SchemaFormItemControl
                  attributes={attributes}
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
