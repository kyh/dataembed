"use client";

import { useId, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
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

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";

import type { BlankValues, SchemaField } from "./json-schema";
import {
  changedValues,
  fieldError,
  initialValuesOf,
  parseObjectSchema,
  submittableValues,
} from "./json-schema";

const textValue = (value: JsonValue | undefined): string => {
  const parsed = z.union([z.string(), z.number()]).safeParse(value);
  return parsed.success ? String(parsed.data) : "";
};

const idsSchema = z.array(z.string());

interface SchemaFieldInputProps {
  /** The object's attributes, for fields that name one. */
  attributes: readonly Attribute[];
  disabled: boolean;
  error: string | null;
  field: SchemaField;
  onChange: (value: JsonValue) => void;
  value: JsonValue | undefined;
}

type AttributeField = Extract<SchemaField, { kind: "attribute" }>;

const eligibleFor = (field: AttributeField, attributes: readonly Attribute[]) =>
  attributes.filter(
    (attribute) => field.types.length === 0 || field.types.includes(attribute.type),
  );

/** Field description and error, linked to the input by `describedBy`. */
const FieldNotes = ({
  describedBy,
  error,
  field,
}: {
  describedBy: string | undefined;
  error: string | null;
  field: SchemaField;
}) => (
  <>
    {field.description ? (
      <FieldDescription id={describedBy}>{field.description}</FieldDescription>
    ) : null}
    {error ? <FieldError>{error}</FieldError> : null}
  </>
);

/** A list of attributes, as a checklist in the object's order. */
const AttributeChecklist = ({
  attributes,
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: AttributeField }) => {
  const id = useId();
  const chosen = idsSchema.safeParse(value).data ?? [];
  const eligible = eligibleFor(field, attributes);
  return (
    <FieldSet data-invalid={error !== null}>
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
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...chosen, attribute.id]
                      : chosen.filter((chosenId) => chosenId !== attribute.id),
                  )
                }
              />
              <FieldLabel htmlFor={`${id}-${attribute.id}`} className="font-normal">
                {attribute.label}
              </FieldLabel>
            </Field>
          ))}
        </div>
      )}
      <FieldNotes describedBy={undefined} error={error} field={field} />
    </FieldSet>
  );
};

/** One attribute of the object, picked from those of the types the field takes. */
const AttributeSelect = ({
  attributes,
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: AttributeField }) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
  const eligible = eligibleFor(field, attributes);
  const selected = eligible.find((attribute) => attribute.id === value) ?? null;
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      <Select
        value={selected?.id ?? null}
        onValueChange={(next) => onChange(next ?? null)}
        disabled={disabled}
      >
        <SelectTrigger id={id} className="w-full" aria-describedby={describedBy}>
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
      <FieldNotes describedBy={describedBy} error={error} field={field} />
    </Field>
  );
};

const EnumSelect = ({
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: Extract<SchemaField, { kind: "enum" }> }) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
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
          <SelectValue placeholder={field.placeholder ?? "Choose…"} />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((option) => (
            <SelectItem key={String(option)} value={String(option)}>
              {String(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldNotes describedBy={describedBy} error={error} field={field} />
    </Field>
  );
};

/** A number's input, in a wrapper: a field stretches its children, and this keeps its width. */
const NumberInput = ({
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: Extract<SchemaField, { kind: "number" }> }) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      <div>
        <Input
          id={id}
          type="number"
          inputMode={field.integer ? "numeric" : "decimal"}
          className="w-40"
          value={textValue(value)}
          min={field.minimum ?? undefined}
          max={field.maximum ?? undefined}
          step={field.integer ? 1 : "any"}
          placeholder={field.placeholder ?? undefined}
          disabled={disabled}
          aria-invalid={error !== null}
          aria-describedby={describedBy}
          onChange={(event) => {
            const text = event.target.value;
            onChange(text.trim() === "" ? null : Number(text));
          }}
        />
      </div>
      <FieldNotes describedBy={describedBy} error={error} field={field} />
    </Field>
  );
};

const TextInput = ({
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: Extract<SchemaField, { kind: "text" }> }) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
  const props = {
    "aria-describedby": describedBy,
    "aria-invalid": error !== null,
    disabled,
    id,
    maxLength: field.maxLength ?? undefined,
    placeholder: field.placeholder ?? undefined,
    value: textValue(value),
  };
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
      {field.multiline ? (
        <Textarea
          {...props}
          className="min-h-24"
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input {...props} onChange={(event) => onChange(event.target.value)} />
      )}
      <FieldNotes describedBy={describedBy} error={error} field={field} />
    </Field>
  );
};

const BooleanInput = ({
  disabled,
  error,
  field,
  onChange,
  value,
}: SchemaFieldInputProps & { field: Extract<SchemaField, { kind: "boolean" }> }) => {
  const id = useId();
  const describedBy = field.description ? `${id}-description` : undefined;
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
        <FieldNotes describedBy={describedBy} error={null} field={field} />
      </div>
    </Field>
  );
};

const SchemaFieldInput = (props: SchemaFieldInputProps) => {
  const { field } = props;
  switch (field.kind) {
    case "attribute": {
      return field.many ? (
        <AttributeChecklist {...props} field={field} />
      ) : (
        <AttributeSelect {...props} field={field} />
      );
    }
    case "boolean": {
      return <BooleanInput {...props} field={field} />;
    }
    case "enum": {
      return <EnumSelect {...props} field={field} />;
    }
    case "number": {
      return <NumberInput {...props} field={field} />;
    }
    case "text": {
      return <TextInput {...props} field={field} />;
    }
    default: {
      return null;
    }
  }
};

interface SchemaFieldsProps {
  /** The object's attributes, for fields that name one (`attributeRef`). */
  attributes?: readonly Attribute[];
  disabled?: boolean;
  /** Show validation messages (after a submit attempt). */
  showErrors?: boolean;
  fields: SchemaField[];
  onChange: (next: JsonObject) => void;
  values: JsonObject;
}

const NO_ATTRIBUTES: readonly Attribute[] = [];

/** Controlled inputs for parsed schema fields; use it to embed schema fields in another form. */
export const SchemaFields = ({
  attributes = NO_ATTRIBUTES,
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
        attributes={attributes}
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
  /** The object's attributes, for fields that name one (`attributeRef`). */
  attributes?: readonly Attribute[];
  /** What a cleared field submits (`json-schema.ts`); `omit` by default. */
  blank?: BlankValues;
  /** Why the last submit failed, shown beside the button (the caller turned its toast off). */
  error?: string | null;
  onCancel?: () => void;
  onSubmit: (values: JsonObject) => void;
  /** Shows the values without letting them change (no buttons). */
  readOnly?: boolean;
  /** A JSON Schema object (a plugin action's `input`, a plugin's settings, a view's options). */
  schema: JsonObject;
  submitLabel: string;
  submitting?: boolean;
  /**
   * What is stored: the form starts from it and submits only what changed (with Discard to go
   * back). Without it the form starts from the schema's defaults and submits every value.
   */
  values?: JsonObject;
}

const FormButtons = ({
  children,
  error,
}: {
  children: ReactNode;
  error: string | null | undefined;
}) => (
  <div className="flex flex-wrap items-center justify-end gap-2">
    {error ? (
      <p role="alert" className="mr-auto text-sm text-destructive">
        {error}
      </p>
    ) : null}
    {children}
  </div>
);

/**
 * A form generated from a JSON Schema: string (textarea when longer than 200 characters, the
 * first example as placeholder), number/integer, boolean, enum and attribute properties,
 * validated before submit. Plugin actions without a custom form, plugin settings and contribution
 * options use it.
 */
export const JsonSchemaForm = ({
  attributes,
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
  const initial = useMemo(() => initialValuesOf(fields, stored), [fields, stored]);
  const [values, setValues] = useState<JsonObject>(initial);
  const [attempted, setAttempted] = useState(false);
  const valid = fields.every((field) => fieldError(field, values[field.key]) === null);
  const submitted = submittableValues(fields, values, blank);
  // What the stored values would submit as they are: a blank that stays blank isn't a change.
  const unchanged = useMemo(
    () => submittableValues(fields, initial, blank),
    [blank, fields, initial],
  );
  const changes = stored === undefined ? submitted : changedValues(submitted, unchanged);
  const dirty = stored === undefined || Object.keys(changes).length > 0;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (valid && dirty && !submitting && !readOnly) {
      onSubmit(changes);
    }
  };

  return (
    <form className="flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
      {fields.length > 0 ? (
        <SchemaFields
          attributes={attributes}
          fields={fields}
          values={values}
          onChange={setValues}
          disabled={submitting || readOnly}
          showErrors={attempted}
        />
      ) : null}
      {unsupported.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Not editable here (defaults apply): {unsupported.join(", ")}.
        </p>
      ) : null}
      {readOnly ? null : (
        <FormButtons error={error}>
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
                setValues(initial);
                setAttempted(false);
              }}
            >
              Discard
            </Button>
          )}
          <Button type="submit" loading={submitting} disabled={!dirty || (attempted && !valid)}>
            {submitLabel}
          </Button>
        </FormButtons>
      )}
    </form>
  );
};
