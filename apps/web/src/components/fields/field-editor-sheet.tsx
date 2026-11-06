"use client";

import { createElement, useId, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowLeftIcon, DatabaseIcon, SparklesIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@repo/ui/components/sheet";
import { Textarea } from "@repo/ui/components/textarea";

import type {
  Attribute,
  AttributeConfigInput,
  AttributeConfigPatch,
} from "@repo/contract/crm/attribute-schema";
import {
  attributeConfigPatchSchema,
  isCoreAttributeType,
} from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginFieldTypeInfo } from "@/components/plugins/use-plugins";
import { nameKey } from "@repo/contract/workspace/display-name";
import { AppIcon } from "@/components/app/app-icon";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { SchemaFields } from "@/components/forms/json-schema-form";
import { usePluginCatalog } from "@/components/plugins/use-plugins";
import { typeIconOf, typeLabelOf } from "@/lib/attribute-types";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { FieldTypePicker } from "./field-type-picker";
import type { DraftOption } from "./select-options-editor";
import {
  draftOptionsOf,
  optionsError,
  SelectOptionsEditor,
  toSelectOptions,
} from "./select-options-editor";
import { useSaveAttribute } from "./use-attribute-mutations";

interface FieldDraft {
  currency: string;
  description: string;
  label: string;
  max: number;
  options: DraftOption[];
  plugin: JsonObject;
  targetObjectId: string | null;
}

const draftOf = (attribute: Attribute | null): FieldDraft => ({
  currency: attribute?.config.currency ?? "USD",
  description: attribute?.description ?? "",
  label: attribute?.label ?? "",
  max: attribute?.config.max ?? 5,
  options: draftOptionsOf(attribute?.config.options),
  plugin: attribute?.config.plugin ?? {},
  targetObjectId: attribute?.config.reference?.targetObjectId ?? null,
});

const isSelectType = (type: string) => type === "select" || type === "multi_select";

/**
 * The config an attribute of `type` is saved with, as a patch of the stored one; null for a
 * reference, whose target is set only when it is created (`createConfigOf`).
 */
const configOf = (type: string, draft: FieldDraft): AttributeConfigPatch | null => {
  if (isSelectType(type)) {
    return { options: toSelectOptions(draft.options) };
  }
  switch (type) {
    case "currency": {
      return { currency: draft.currency.trim().toUpperCase() };
    }
    case "rating": {
      return { max: draft.max };
    }
    case "record_reference": {
      return null;
    }
    default: {
      return isCoreAttributeType(type) ? {} : { plugin: draft.plugin };
    }
  }
};

/** The config a new attribute is created with: a reference names its target object. */
const createConfigOf = (type: string, draft: FieldDraft): AttributeConfigInput =>
  type === "record_reference" && draft.targetObjectId
    ? { reference: { targetObject: draft.targetObjectId } }
    : (configOf(type, draft) ?? {});

const draftError = (type: string, draft: FieldDraft, creating: boolean): string | null => {
  if (draft.label.trim() === "") {
    return "Give the field a name.";
  }
  if (isSelectType(type)) {
    return optionsError(draft.options);
  }
  // The contract's own check of the type's settings (currency code, rating maximum).
  const parsed = attributeConfigPatchSchema.safeParse(configOf(type, draft) ?? {});
  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? "Check the field's settings.";
  }
  if (type === "record_reference" && !draft.targetObjectId) {
    return "Choose the object this field links to.";
  }
  if (!isCoreAttributeType(type)) {
    // The plugin's own check of its config ("Write a prompt"), as the server will do.
    const binding = appRegistry.fieldType(type)?.binding;
    return binding?.validateConfig?.({ plugin: draft.plugin }, { creating }) ?? null;
  }
  return null;
};

interface TypeConfigProps {
  attribute: Attribute | null;
  attributes: Attribute[];
  disabled: boolean;
  draft: FieldDraft;
  object: CrmObject;
  onChange: (change: Partial<FieldDraft>) => void;
  pluginInfo: PluginFieldTypeInfo | null;
  type: string;
}

/** The type-specific part of the editor. */
const TypeConfig = ({
  attribute,
  attributes,
  disabled,
  draft,
  object,
  onChange,
  pluginInfo,
  type,
}: TypeConfigProps) => {
  const id = useId();
  const objects = useQuery({
    ...orpc.objects.list.queryOptions({ input: {} }),
    enabled: type === "record_reference",
  });
  const pluginSchema = useMemo(
    () => (pluginInfo?.config ? parseObjectSchema(pluginInfo.config) : null),
    [pluginInfo],
  );

  if (isSelectType(type)) {
    return (
      <Field>
        <FieldLabel>Options</FieldLabel>
        <SelectOptionsEditor
          value={draft.options}
          onChange={(options) => onChange({ options })}
          disabled={disabled}
        />
      </Field>
    );
  }
  if (type === "currency") {
    return (
      <Field>
        <FieldLabel htmlFor={id}>Currency</FieldLabel>
        <Input
          id={id}
          className="w-28 uppercase"
          maxLength={3}
          value={draft.currency}
          disabled={disabled}
          onChange={(event) => onChange({ currency: event.target.value })}
        />
        <FieldDescription>An ISO 4217 code: USD, EUR, GBP, JPY…</FieldDescription>
      </Field>
    );
  }
  if (type === "rating") {
    return (
      <Field>
        <FieldLabel htmlFor={id}>Highest rating</FieldLabel>
        <Input
          id={id}
          type="number"
          className="w-28"
          min={1}
          max={10}
          value={draft.max}
          disabled={disabled}
          onChange={(event) => onChange({ max: Number(event.target.value) })}
        />
      </Field>
    );
  }
  if (type === "record_reference") {
    const targets = (objects.data?.objects ?? []).filter(
      (candidate) => candidate.origin === "managed",
    );
    const current = targets.find((candidate) => candidate.id === draft.targetObjectId);
    return (
      <Field>
        <FieldLabel htmlFor={id}>Links to</FieldLabel>
        <Select
          value={draft.targetObjectId}
          onValueChange={(value) => onChange({ targetObjectId: value })}
          disabled={disabled || attribute !== null}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder="Choose an object">
              {current ? (
                <span className="flex items-center gap-2">
                  <AppIcon name={current.icon} className="size-4" />
                  {current.labelPlural}
                </span>
              ) : null}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {targets.map((target) => (
              <SelectItem key={target.id} value={target.id}>
                <AppIcon name={target.icon} className="size-4" />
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
  }
  if (isCoreAttributeType(type)) {
    return null;
  }
  const ConfigForm = appRegistry.fieldType(type)?.binding.ConfigForm;
  if (ConfigForm) {
    return createElement(ConfigForm, {
      attribute,
      attributes,
      disabled,
      object,
      onChange: (next) => onChange({ plugin: next.plugin ?? {} }),
      value: { plugin: draft.plugin },
    });
  }
  if (pluginSchema && pluginSchema.fields.length > 0) {
    return (
      <SchemaFields
        fields={pluginSchema.fields}
        values={draft.plugin}
        disabled={disabled}
        onChange={(plugin) => onChange({ plugin })}
      />
    );
  }
  return null;
};

const StorageNote = ({ object, type }: { object: CrmObject; type: string }) => {
  let note: ReactNode = null;
  if (!isCoreAttributeType(type)) {
    note = (
      <>
        <SparklesIcon className="mt-0.5 size-3.5 shrink-0" />
        Values are computed by the plugin and stored in dataembed, next to your records.
      </>
    );
  } else if (object.origin !== "managed") {
    note = (
      <>
        <DatabaseIcon className="mt-0.5 size-3.5 shrink-0" />
        {object.labelPlural} live in a connected database, which dataembed never alters: this
        field&apos;s values are stored in dataembed.
      </>
    );
  }
  return note ? (
    <p className="flex gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
      {note}
    </p>
  ) : null;
};

interface FieldEditorFormProps {
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  onDone: () => void;
}

const FieldEditorForm = ({ attribute, attributes, object, onDone }: FieldEditorFormProps) => {
  const labelId = useId();
  const descriptionId = useId();
  const catalog = usePluginCatalog();
  const save = useSaveAttribute();
  const [type, setType] = useState<string | null>(attribute?.type ?? null);
  const [draft, setDraft] = useState<FieldDraft>(() => draftOf(attribute));
  const [attempted, setAttempted] = useState(false);
  const creating = attribute === null;

  if (type === null) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Add a field</SheetTitle>
          <SheetDescription>Pick what kind of value it holds.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <FieldTypePicker
            allowReferences={object.origin === "managed"}
            pluginTypes={catalog.enabledFieldTypes}
            onPick={setType}
          />
        </div>
      </>
    );
  }

  const pluginInfo = catalog.fieldTypeInfo(type);
  // Field names can't repeat in an object (whatever their case): said before the server does.
  const taken =
    draft.label.trim() === ""
      ? undefined
      : attributes.find(
          (other) => other.id !== attribute?.id && nameKey(other.label) === nameKey(draft.label),
        );
  const takenError = taken
    ? `${object.labelPlural} already has a field called “${taken.label}”.`
    : null;
  const error = takenError ?? draftError(type, draft, creating);
  const change = (patch: Partial<FieldDraft>) => {
    // A server error was about the draft as it was.
    save.reset();
    setDraft((previous) => ({ ...previous, ...patch }));
  };
  // The draft's own problem once a save was attempted, else what the server said.
  const footerError =
    (attempted && error !== takenError ? error : null) ?? save.error?.message ?? null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (error !== null || save.isPending) {
      return;
    }
    const description = draft.description.trim();
    if (creating) {
      save.create.mutate(
        {
          config: createConfigOf(type, draft),
          description: description === "" ? undefined : description,
          label: draft.label.trim(),
          object: object.id,
          type,
        },
        { onSuccess: onDone },
      );
    } else {
      // The settings only when they changed: a rename alone leaves the records reading as they
      // did, so their lists aren't read again (`mutation-effects.ts`).
      const config = configOf(type, draft);
      const configChanged =
        JSON.stringify(config) !== JSON.stringify(configOf(type, draftOf(attribute)));
      save.update.mutate(
        {
          attribute: attribute.id,
          config: config !== null && configChanged ? config : undefined,
          description: description === "" ? null : description,
          label: draft.label.trim(),
          object: object.id,
        },
        { onSuccess: onDone },
      );
    }
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
      <SheetHeader>
        <SheetTitle>{creating ? "New field" : `Edit ${attribute.label}`}</SheetTitle>
        <SheetDescription className="flex items-center gap-1.5">
          <AppIcon name={typeIconOf(type, pluginInfo)} className="size-3.5" />
          {typeLabelOf(type, pluginInfo)}
          {creating ? (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto px-1"
              onClick={() => setType(null)}
            >
              <ArrowLeftIcon />
              Change type
            </Button>
          ) : null}
        </SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <FieldGroup className="gap-5">
          <Field data-invalid={takenError !== null || (attempted && draft.label.trim() === "")}>
            <FieldLabel htmlFor={labelId}>Name</FieldLabel>
            <Input
              id={labelId}
              autoFocus
              value={draft.label}
              maxLength={80}
              disabled={save.isPending}
              onChange={(event) => change({ label: event.target.value })}
            />
            {takenError ? <FieldError>{takenError}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={descriptionId}>Description</FieldLabel>
            <Textarea
              id={descriptionId}
              value={draft.description}
              maxLength={500}
              placeholder="Optional. Helps teammates and agents fill it in."
              disabled={save.isPending}
              onChange={(event) => change({ description: event.target.value })}
            />
          </Field>
          <TypeConfig
            type={type}
            draft={draft}
            onChange={change}
            attribute={attribute}
            attributes={attributes}
            object={object}
            pluginInfo={pluginInfo}
            disabled={save.isPending}
          />
          {creating ? <StorageNote object={object} type={type} /> : null}
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        {footerError ? <FieldError className="mr-auto">{footerError}</FieldError> : null}
        <Button type="submit" loading={save.isPending}>
          {creating ? "Create field" : "Save"}
        </Button>
      </SheetFooter>
    </form>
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
 * Creates or edits a field: name, description and its type's settings (select options, currency,
 * rating scale, reference target, or a plugin type's own config form). Shared by the records
 * grid and the object settings page.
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
