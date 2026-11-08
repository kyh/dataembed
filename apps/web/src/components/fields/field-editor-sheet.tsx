"use client";

import { createElement, useId, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-form";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { toast } from "@repo/ui/components/sonner";
import { Textarea } from "@repo/ui/components/textarea";
import { useAppForm } from "@repo/ui/lib/form";
import { z } from "zod";

import type {
  Attribute,
  AttributeConfigInput,
  AttributeConfigPatch,
} from "@repo/contract/crm/attribute-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { updateAttributeInput } from "@repo/contract/object/object-schema";
import type { NewColumn } from "@repo/contract/schema/schema-op-schema";
import {
  columnNameSchema,
  newColumnSchema,
  toSqlName,
} from "@repo/contract/schema/schema-op-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { SchemaFields } from "@/components/forms/json-schema-form";
import type { SchemaChange } from "@/components/schema/sql-preview";
import { SchemaPreviewPanel, useSchemaPreview } from "@/components/schema/sql-preview";
import { orpc } from "@/orpc/client";
import type { ClientFieldType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import { useSaveAttribute } from "./use-attribute-mutations";

/** An attribute's config as the editor drafts it: the input form (a reference names its target). */
const draftConfigOf = (attribute: Attribute): AttributeConfigInput => {
  const { reference, ...parts } = attribute.config;
  return reference ? { ...parts, reference: { targetObject: reference.targetObjectId } } : parts;
};

/** The parts of a draft an update may change: all but the reference, whose target never does. */
const patchOf = (config: AttributeConfigInput): AttributeConfigPatch => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
  plugin: config.plugin,
});

/**
 * The first problem with a draft's settings: the type's own check (a currency code, a prompt),
 * then its declared config's.
 */
const configError = (
  fieldType: ClientFieldType | null,
  config: AttributeConfigInput,
  creating: boolean,
): string | null => {
  if (!fieldType) {
    return null;
  }
  const own = fieldType.binding.validateConfig?.(config, { creating }) ?? null;
  if (own !== null || !fieldType.declaration.config) {
    return own;
  }
  const parsed = fieldType.declaration.config.safeParse(config.plugin ?? {});
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the field's settings.");
};

/** A plugin type's settings with no form of its own: fields generated from its declared config. */
const DeclaredConfigFields = ({
  attributes,
  disabled,
  onChange,
  schema,
  value,
}: {
  attributes: readonly Attribute[];
  disabled: boolean;
  onChange: (next: AttributeConfigInput) => void;
  schema: z.ZodObject;
  value: AttributeConfigInput;
}) => {
  const { fields } = useMemo(
    () => parseObjectSchema(jsonObjectSchema.parse(z.toJSONSchema(schema, { io: "input" }))),
    [schema],
  );
  return fields.length > 0 ? (
    <SchemaFields
      attributes={attributes}
      fields={fields}
      values={value.plugin ?? {}}
      disabled={disabled}
      onChange={(plugin) => onChange({ ...value, plugin })}
    />
  ) : null;
};

/** The type's settings: its own form, else one generated from its declared config, else none. */
const TypeConfig = ({
  attribute,
  attributes,
  disabled,
  fieldType,
  object,
  onChange,
  value,
}: {
  /** Null for a field being added. */
  attribute: Attribute | null;
  attributes: Attribute[];
  disabled: boolean;
  fieldType: ClientFieldType | null;
  object: CrmObject;
  onChange: (next: AttributeConfigInput) => void;
  value: AttributeConfigInput;
}) => {
  const ConfigForm = fieldType?.binding.ConfigForm;
  if (ConfigForm) {
    return createElement(ConfigForm, { attribute, attributes, disabled, object, onChange, value });
  }
  const schema = fieldType?.declaration.config;
  return schema ? (
    <DeclaredConfigFields
      attributes={attributes}
      disabled={disabled}
      schema={schema}
      value={value}
      onChange={onChange}
    />
  ) : null;
};

const fieldLabel = updateAttributeInput.shape.label;

/**
 * Field names can't repeat in an object (whatever their case): said before the server does.
 * `attribute`: the field being renamed, null for one being added.
 */
const takenNameError = (
  object: CrmObject,
  attributes: readonly Attribute[],
  attribute: Attribute | null,
  label: string,
): string | null => {
  const taken =
    label.trim() === ""
      ? undefined
      : attributes.find(
          (other) => other.id !== attribute?.id && nameKey(other.label) === nameKey(label),
        );
  return taken ? `${object.labelPlural} already has a field called “${taken.label}”.` : null;
};

/** The type a field holds: its column's, so it never changes here. */
const TypeHeading = ({ fieldType, type }: { fieldType: ClientFieldType | null; type: string }) => (
  <SheetDescription className="flex items-center gap-1.5">
    <Icon name={fieldType?.declaration.icon} className="size-3.5" />
    {fieldType?.declaration.label ?? type}
  </SheetDescription>
);

interface FieldSettingsFormProps {
  attribute: Attribute;
  attributes: Attribute[];
  object: CrmObject;
  onDone: () => void;
}

/** A field's name, description and its type's settings. */
const FieldSettingsForm = ({ attribute, attributes, object, onDone }: FieldSettingsFormProps) => {
  const workspace = useWorkspaceSlug();
  const descriptionId = useId();
  const save = useSaveAttribute();
  const [config, setConfig] = useState<AttributeConfigInput>(() => draftConfigOf(attribute));
  const { type } = attribute;
  const fieldType = appRegistry.fieldType(type);
  const configProblem = configError(fieldType, config, false);
  const form = useAppForm({
    defaultValues: { description: attribute.description ?? "", label: attribute.label },
    // A server error was about the draft as it was.
    listeners: { onChange: () => save.reset() },
    onSubmit: ({ value }) => {
      if (configProblem !== null) {
        return;
      }
      const trimmed = value.description.trim();
      // The settings only when they changed: a rename alone sends none.
      const patch = patchOf(config);
      const changed = JSON.stringify(patch) !== JSON.stringify(patchOf(draftConfigOf(attribute)));
      save.mutate(
        {
          attribute: attribute.id,
          config: changed ? patch : undefined,
          description: trimmed === "" ? null : trimmed,
          label: value.label.trim(),
          object: object.id,
          workspace,
        },
        { onSuccess: onDone },
      );
    },
  });
  const attempted = useStore(form.store, (state) => state.submissionAttempts > 0);
  // The settings' own problem once a save was attempted, else what the server said.
  const footerError = (attempted ? configProblem : null) ?? save.error?.message ?? null;
  const changeConfig = (next: AttributeConfigInput) => {
    save.reset();
    setConfig(next);
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <SheetHeader>
        <SheetTitle>Edit {attribute.label}</SheetTitle>
        <TypeHeading fieldType={fieldType} type={type} />
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <FieldGroup className="gap-5">
          <form.AppField
            name="label"
            validators={{
              onChange: ({ value }) =>
                (fieldLabel.safeParse(value).success
                  ? takenNameError(object, attributes, attribute, value)
                  : "Give the field a name.") ?? undefined,
            }}
          >
            {(field) => (
              <field.TextField label="Name" autoFocus maxLength={80} disabled={save.isPending} />
            )}
          </form.AppField>
          <form.Field name="description">
            {(field) => (
              <Field>
                <FieldLabel htmlFor={descriptionId}>Description</FieldLabel>
                <Textarea
                  id={descriptionId}
                  name={field.name}
                  value={field.state.value}
                  maxLength={500}
                  placeholder="Optional. Helps teammates and agents fill it in."
                  disabled={save.isPending}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
              </Field>
            )}
          </form.Field>
          <TypeConfig
            attribute={attribute}
            attributes={attributes}
            disabled={save.isPending}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={changeConfig}
          />
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        {footerError ? <FieldError className="mr-auto">{footerError}</FieldError> : null}
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      </SheetFooter>
    </form>
  );
};

interface FieldEditorSheetProps {
  /** The field to edit; the sheet shows nothing without one. */
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Edits a field: name, description and its type's settings (the type's own form, or one generated
 * from its declared config). Shared by the records grid and the object settings page.
 */
export const FieldEditorSheet = ({
  attribute,
  attributes,
  object,
  onOpenChange,
  open,
}: FieldEditorSheetProps) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent className="w-full gap-0 sm:max-w-md">
      {open && attribute ? (
        <FieldSettingsForm
          key={attribute.id}
          attribute={attribute}
          attributes={attributes}
          object={object}
          onDone={() => onOpenChange(false)}
        />
      ) : null}
    </SheetContent>
  </Sheet>
);

/**
 * A new field as its form drafts it, but its type's settings: those are the type's own form's
 * (`TypeConfig`), and their JSON type is too deep for the form's field paths.
 */
interface NewFieldDraft {
  label: string;
  name: string;
  type: string;
}

const NEW_FIELD: NewFieldDraft = { label: "", name: "", type: "text" };

/** The parts of a draft's settings a new column is added with (`schema.change`). */
const newColumnConfig = (config: AttributeConfigInput): NewColumn["config"] => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
  reference: config.reference,
});

/** The column a draft adds, once its name, column and settings are complete; else null. */
const newColumnOf = (
  draft: NewFieldDraft,
  config: AttributeConfigInput,
  problem: string | null,
) => {
  const column = {
    config: newColumnConfig(config),
    label: draft.label.trim(),
    name: draft.name,
    type: draft.type,
  };
  return problem === null && newColumnSchema.safeParse(column).success ? column : null;
};

/**
 * A new field: a column added to the object's table (`schema.change`), its name, column name
 * (from the name until edited), type and the type's settings. It runs once the preview of its
 * statement is in, so the person confirms what the database is asked to do.
 */
const AddFieldForm = ({
  attributes,
  object,
  onDone,
}: Omit<FieldSettingsFormProps, "attribute">) => {
  const workspace = useWorkspaceSlug();
  const typeOptions = appRegistry.fieldTypes
    .filter((fieldType) => fieldType.declaration.offered !== false)
    .map((fieldType) => ({ label: fieldType.declaration.label, value: fieldType.type }));
  const apply = useMutation(orpc.schema.change.mutationOptions({ meta: { errorToast: false } }));
  const [config, setConfig] = useState<AttributeConfigInput>({});
  const form = useAppForm({
    defaultValues: NEW_FIELD,
    onSubmit: ({ value }) => {
      const column = newColumnOf(value, config, null);
      if (column === null) {
        return;
      }
      apply.mutate(
        { columns: [column], target: { kind: "object", object: object.id }, workspace },
        {
          onSuccess: () => {
            toast.success(`${column.label} added to ${object.labelPlural}`);
            onDone();
          },
        },
      );
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const fieldType = appRegistry.fieldType(draft.type);
  const problem =
    takenNameError(object, attributes, null, draft.label) ?? configError(fieldType, config, true);
  const column = newColumnOf(draft, config, problem);
  const change: SchemaChange | null =
    column === null ? null : { columns: [column], target: { kind: "object", object: object.id } };
  const preview = useSchemaPreview(change);
  const ready =
    change !== null &&
    !preview.isError &&
    !preview.isPlaceholderData &&
    preview.data?.refusal === null;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <SheetHeader>
        <SheetTitle>New field</SheetTitle>
        <SheetDescription>
          A new column in {object.sourceSchema}.{object.sourceTable}.
        </SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <FieldGroup className="gap-5">
          <form.AppField
            name="label"
            listeners={{
              onChange: ({ value }) => {
                if (form.getFieldMeta("name")?.isDirty !== true) {
                  form.setFieldValue("name", toSqlName(value), { dontUpdateMeta: true });
                }
              },
            }}
            validators={{
              onChange: ({ value }) => takenNameError(object, attributes, null, value) ?? undefined,
            }}
          >
            {(field) => (
              <field.TextField label="Name" autoFocus maxLength={80} placeholder="Deal stage" />
            )}
          </form.AppField>
          <form.AppField name="name" validators={{ onChange: columnNameSchema }}>
            {(field) => (
              <field.TextField
                label="Column"
                description="Lowercase letters, digits and _: nobody has to quote it in SQL."
                maxLength={63}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                className="[&_input]:font-mono"
              />
            )}
          </form.AppField>
          <form.AppField name="type" listeners={{ onChange: () => setConfig({}) }}>
            {(field) => <field.SelectField label="Type" options={typeOptions} />}
          </form.AppField>
          <TypeConfig
            attribute={null}
            attributes={attributes}
            disabled={apply.isPending}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={setConfig}
          />
          {change === null ? null : <SchemaPreviewPanel preview={preview} />}
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        {apply.error ? <FieldError className="mr-auto">{apply.error.message}</FieldError> : null}
        <Button type="submit" disabled={!ready} loading={apply.isPending}>
          Add column
        </Button>
      </SheetFooter>
    </form>
  );
};

interface AddFieldSheetProps {
  attributes: Attribute[];
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Adds a field to an object: a new column in its table, previewed before it runs. */
export const AddFieldSheet = ({ attributes, object, onOpenChange, open }: AddFieldSheetProps) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent className="w-full gap-0 sm:max-w-md">
      {open ? (
        <AddFieldForm attributes={attributes} object={object} onDone={() => onOpenChange(false)} />
      ) : null}
    </SheetContent>
  </Sheet>
);
