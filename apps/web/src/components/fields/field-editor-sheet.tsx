"use client";

import { createElement, useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeftIcon, DatabaseIcon, SparklesIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { Input } from "@repo/ui/components/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { Textarea } from "@repo/ui/components/textarea";
import { z } from "zod";

import type {
  Attribute,
  AttributeConfigInput,
  AttributeConfigPatch,
} from "@repo/contract/crm/attribute-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { SchemaFields } from "@/components/forms/json-schema-form";
import { usePluginCatalog } from "@/components/plugins/use-plugins";
import type { ClientFieldType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import { FieldTypePicker } from "./field-type-picker";
import { useSaveAttribute } from "./use-attribute-mutations";

/** An attribute's config as the editor drafts it: the input form (a reference names its target). */
const draftConfigOf = (attribute: Attribute | null): AttributeConfigInput => {
  if (!attribute) {
    return {};
  }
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

/** Whether a type's values need a column (a reference's foreign key): only on managed objects. */
const needsColumn = ({ declaration }: ClientFieldType) =>
  declaration.storage !== "overlay" && declaration.storage.only === true;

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

/** Where a new field's values will live, when that isn't the object's own table. */
const StorageNote = ({ fieldType, object }: { fieldType: ClientFieldType; object: CrmObject }) => {
  if (fieldType.declaration.storage === "overlay") {
    return (
      <p className="flex gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        <SparklesIcon className="mt-0.5 size-3.5 shrink-0" />
        {fieldType.declaration.cellAction === undefined
          ? "Values are stored in dataembed, next to your records."
          : "Values are computed by the plugin and stored in dataembed, next to your records."}
      </p>
    );
  }
  return object.origin === "managed" ? null : (
    <p className="flex gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
      <DatabaseIcon className="mt-0.5 size-3.5 shrink-0" />
      {object.labelPlural} live in a connected database, which dataembed never alters: this
      field&apos;s values are stored in dataembed.
    </p>
  );
};

/**
 * The types a new field on `object` may take: offered ones whose plugin is on (core types always
 * are; a plugin's show once the plugins are read), a column-only type (a reference) only where
 * dataembed makes the columns.
 */
const useCreatableTypes = (object: CrmObject) => {
  const { plugins } = usePluginCatalog();
  return useMemo(() => {
    const on = new Set(
      plugins.filter((plugin) => plugin.state !== "disabled").map((plugin) => plugin.id),
    );
    return appRegistry.fieldTypes.filter(
      (fieldType) =>
        fieldType.declaration.offered !== false &&
        (fieldType.core || on.has(fieldType.pluginId)) &&
        (object.origin === "managed" || !needsColumn(fieldType)),
    );
  }, [object.origin, plugins]);
};

/** Field names can't repeat in an object (whatever their case): said before the server does. */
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

/** The type a field holds, with a way back to the picker while it is being created. */
const TypeHeading = ({
  fieldType,
  onChangeType,
  type,
}: {
  fieldType: ClientFieldType | null;
  onChangeType: (() => void) | null;
  type: string;
}) => (
  <SheetDescription className="flex items-center gap-1.5">
    <Icon name={fieldType?.declaration.icon} className="size-3.5" />
    {fieldType?.declaration.label ?? type}
    {onChangeType ? (
      <Button type="button" variant="link" size="xs" className="h-auto px-1" onClick={onChangeType}>
        <ArrowLeftIcon />
        Change type
      </Button>
    ) : null}
  </SheetDescription>
);

interface FieldSettingsFormProps {
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  /** Back to the type picker; null once the field exists (its type never changes). */
  onChangeType: (() => void) | null;
  onDone: () => void;
  type: string;
}

/** A field's name, description and its type's settings, saved as a new field or an edit. */
const FieldSettingsForm = ({
  attribute,
  attributes,
  object,
  onChangeType,
  onDone,
  type,
}: FieldSettingsFormProps) => {
  const labelId = useId();
  const descriptionId = useId();
  const save = useSaveAttribute();
  const [label, setLabel] = useState(attribute?.label ?? "");
  const [description, setDescription] = useState(attribute?.description ?? "");
  const [config, setConfig] = useState<AttributeConfigInput>(() => draftConfigOf(attribute));
  const [attempted, setAttempted] = useState(false);
  const fieldType = appRegistry.fieldType(type);

  const takenError = takenNameError(object, attributes, attribute, label);
  const error =
    (label.trim() === "" ? "Give the field a name." : takenError) ??
    configError(fieldType, config, attribute === null);
  // The draft's own problem once a save was attempted, else what the server said.
  const footerError =
    (attempted && error !== takenError ? error : null) ?? save.error?.message ?? null;
  // A server error was about the draft as it was.
  const changeLabel = (next: string) => {
    save.reset();
    setLabel(next);
  };
  const changeDescription = (next: string) => {
    save.reset();
    setDescription(next);
  };
  const changeConfig = (next: AttributeConfigInput) => {
    save.reset();
    setConfig(next);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (error !== null || save.isPending) {
      return;
    }
    const trimmed = description.trim();
    if (attribute === null) {
      save.create.mutate(
        {
          config,
          description: trimmed === "" ? undefined : trimmed,
          label: label.trim(),
          object: object.id,
          type,
        },
        { onSuccess: onDone },
      );
      return;
    }
    // The settings only when they changed: a rename alone leaves the records reading as they
    // did, so their lists aren't read again (`mutation-effects.ts`).
    const patch = patchOf(config);
    const changed = JSON.stringify(patch) !== JSON.stringify(patchOf(draftConfigOf(attribute)));
    save.update.mutate(
      {
        attribute: attribute.id,
        config: changed ? patch : undefined,
        description: trimmed === "" ? null : trimmed,
        label: label.trim(),
        object: object.id,
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
      <SheetHeader>
        <SheetTitle>{attribute ? `Edit ${attribute.label}` : "New field"}</SheetTitle>
        <TypeHeading fieldType={fieldType} onChangeType={onChangeType} type={type} />
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <FieldGroup className="gap-5">
          <Field data-invalid={takenError !== null || (attempted && label.trim() === "")}>
            <FieldLabel htmlFor={labelId}>Name</FieldLabel>
            <Input
              id={labelId}
              autoFocus
              value={label}
              maxLength={80}
              disabled={save.isPending}
              onChange={(event) => changeLabel(event.target.value)}
            />
            {takenError ? <FieldError>{takenError}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={descriptionId}>Description</FieldLabel>
            <Textarea
              id={descriptionId}
              value={description}
              maxLength={500}
              placeholder="Optional. Helps teammates and agents fill it in."
              disabled={save.isPending}
              onChange={(event) => changeDescription(event.target.value)}
            />
          </Field>
          <TypeConfig
            attribute={attribute}
            attributes={attributes}
            disabled={save.isPending}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={changeConfig}
          />
          {attribute === null && fieldType ? (
            <StorageNote fieldType={fieldType} object={object} />
          ) : null}
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        {footerError ? <FieldError className="mr-auto">{footerError}</FieldError> : null}
        <Button type="submit" loading={save.isPending}>
          {attribute ? "Save" : "Create field"}
        </Button>
      </SheetFooter>
    </form>
  );
};

interface FieldEditorFormProps {
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  onDone: () => void;
}

/** A new field starts from its type; an existing one opens on its settings. */
const FieldEditorForm = ({ attribute, attributes, object, onDone }: FieldEditorFormProps) => {
  const creatable = useCreatableTypes(object);
  const [type, setType] = useState<string | null>(attribute?.type ?? null);
  if (type === null) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Add a field</SheetTitle>
          <SheetDescription>Pick what kind of value it holds.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <FieldTypePicker fieldTypes={creatable} onPick={setType} />
        </div>
      </>
    );
  }
  return (
    <FieldSettingsForm
      key={type}
      attribute={attribute}
      attributes={attributes}
      object={object}
      type={type}
      onChangeType={attribute === null ? () => setType(null) : null}
      onDone={onDone}
    />
  );
};

interface FieldEditorSheetProps {
  /** The field to edit; null to create one. */
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Creates or edits a field: name, description and its type's settings (the type's own form, or
 * one generated from its declared config). Shared by the records grid and the object settings
 * page.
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
      {open ? (
        <FieldEditorForm
          key={attribute?.id ?? "new"}
          attribute={attribute}
          attributes={attributes}
          object={object}
          onDone={() => onOpenChange(false)}
        />
      ) : null}
    </SheetContent>
  </Sheet>
);
