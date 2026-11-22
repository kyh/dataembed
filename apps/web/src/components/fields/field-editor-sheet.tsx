"use client";

import { createElement, useId, useState } from "react";
import { useStore } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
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
import { Switch } from "@repo/ui/components/switch";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useAppForm } from "@repo/ui/lib/form";

import type {
  Attribute,
  AttributeConfigInput,
  AttributeType,
} from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { updateAttributeInput } from "@repo/contract/object/object-schema";
import {
  columnNameSchema,
  newColumnSchema,
  toSqlName,
} from "@repo/contract/schema/schema-op-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useDeleteAttribute } from "@/components/fields/use-attribute-mutations";
import {
  SchemaPreviewPanel,
  useSchemaChange,
  useSchemaPreview,
} from "@/components/schema/schema-change";
import { NOTHING_PREVIEWED } from "@/components/schema/schema-change-state";
import { RenameColumnButton, RetypeColumnButton } from "@/components/schema/alter-dialogs";
import { AlterButton, useMayAlter } from "@/components/schema/schema-alter";
import { orpc } from "@/orpc/client";
import type { ClientFieldType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

const draftConfigOf = (attribute: Attribute) => {
  const { reference, ...parts } = attribute.config;

  return reference ? { ...parts, reference: { targetObject: reference.targetObjectId } } : parts;
};

const patchOf = (config: AttributeConfigInput) => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
});

const configError = (
  fieldType: ClientFieldType | null,
  config: AttributeConfigInput,
  creating: boolean,
) => fieldType?.binding.validateConfig?.(config, { creating }) ?? null;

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

  return ConfigForm
    ? createElement(ConfigForm, { attribute, attributes, disabled, object, onChange, value })
    : null;
};

const fieldLabel = updateAttributeInput.shape.label;

const takenNameError = (
  object: CrmObject,
  attributes: readonly Attribute[],
  attribute: Attribute | null,
  label: string,
) => {
  const taken =
    label.trim() === ""
      ? undefined
      : attributes.find(
          (other) => other.id !== attribute?.id && nameKey(other.label) === nameKey(label),
        );

  return taken ? `${object.labelPlural} already has a field called “${taken.label}”.` : null;
};

const TypeHeading = ({ fieldType, type }: { fieldType: ClientFieldType | null; type: string }) => (
  <SheetDescription className="flex items-center gap-1.5">
    <Icon name={fieldType?.declaration.icon} className="size-3.5" />
    {fieldType?.declaration.label ?? type}
  </SheetDescription>
);

const ColumnActions = ({
  attribute,
  disabled,
  object,
  onDone,
}: {
  attribute: Attribute;
  disabled: boolean;
  object: CrmObject;
  onDone: () => void;
}) => {
  const column = attribute.columnName;
  const table = `${object.sourceSchema}.${object.sourceTable}`;

  return (
    <section
      aria-labelledby={`column-${attribute.id}`}
      className="flex flex-col gap-2 border-t pt-4"
    >
      <div>
        <h3 id={`column-${attribute.id}`} className="text-sm font-medium">
          Column
        </h3>
        <p className="text-xs text-muted-foreground">
          <code className="font-mono">{column}</code> in {table}: {attribute.sourceType}
          {attribute.isArray ? "[]" : ""}, {attribute.isNullable ? "nullable" : "required"}. Changes
          here change the database, and nothing undoes them.
        </p>
      </div>
      <fieldset disabled={disabled} className="flex flex-wrap gap-2">
        <RenameColumnButton column={column} object={object} onDone={onDone} />
        <RetypeColumnButton attribute={attribute} object={object} onDone={onDone} />
        <AlterButton
          label={attribute.isNullable ? "Make required" : "Allow empty"}
          object={object}
          ops={[{ column, nullable: !attribute.isNullable, op: "setNullable" }]}
          title={attribute.isNullable ? `Make ${column} required` : `Let ${column} be empty`}
          confirm={attribute.isNullable ? "Make required" : "Allow empty"}
          description={
            attribute.isNullable
              ? `Every row must hold a value in ${column}: if one doesn't, nothing changes.`
              : `${column} may be left empty (NULL) from now on.`
          }
        />
        <AlterButton
          label="Drop column"
          destructive
          object={object}
          ops={[{ column, op: "dropColumn" }]}
          onDone={onDone}
          title={`Drop the column ${column}`}
          confirm="Drop column"
          description={`Every value of ${column} in ${table} is deleted with it, for good. The field stays, marked missing, until you delete it.`}
        />
      </fieldset>
    </section>
  );
};

const useSaveField = () =>
  useMutation(orpc.attributes.update.mutationOptions({ meta: { errorToast: false } }));

interface FieldSettingsFormProps {
  attribute: Attribute;
  attributes: Attribute[];
  object: CrmObject;
  onDone: () => void;
  save: ReturnType<typeof useSaveField>;
}

const FieldSettingsForm = ({
  attribute,
  attributes,
  object,
  onDone,
  save,
}: FieldSettingsFormProps) => {
  const workspace = useWorkspaceSlug();
  const id = useId();
  const offerUndo = useUndo();
  const confirmDelete = useDeleteAttribute(attribute);
  const [config, setConfig] = useState<AttributeConfigInput>(() => draftConfigOf(attribute));
  const { type } = attribute;
  const fieldType = appRegistry.fieldType(type);
  const configProblem = configError(fieldType, config, false);

  const form = useAppForm({
    defaultValues: {
      description: attribute.description ?? "",
      isHidden: attribute.isHidden,
      label: attribute.label,
    },
    listeners: { onChange: () => save.reset() },
    onSubmit: ({ value }) => {
      if (configProblem !== null) {
        return;
      }

      const trimmed = value.description.trim();
      const patch = patchOf(config);
      const changed = JSON.stringify(patch) !== JSON.stringify(patchOf(draftConfigOf(attribute)));
      save.mutate(
        {
          attribute: attribute.id,
          config: changed ? patch : undefined,
          description: trimmed === "" ? null : trimmed,
          isHidden: value.isHidden,
          label: value.label.trim(),
          object: object.id,
          workspace,
        },
        {
          onSuccess: ({ activityIds, attribute: saved }) => {
            offerUndo(`${saved.label} saved`, activityIds);
            onDone();
          },
        },
      );
    },
  });

  const attempted = useStore(form.store, (state) => state.submissionAttempts > 0);
  const footerError = (attempted ? configProblem : null) ?? save.error?.message ?? null;

  const changeConfig = (next: AttributeConfigInput) => {
    save.reset();
    setConfig(next);
  };

  const mayAlter = useMayAlter(object) && hasLiveColumn(attribute);

  const deleteField =
    confirmDelete &&
    (async () => {
      if ((await confirmDelete().outcome) === "confirmed") {
        onDone();
      }
    });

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
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label="Description"
                maxLength={500}
                placeholder="Optional. Helps teammates and agents fill it in."
                disabled={save.isPending}
              />
            )}
          </form.AppField>
          <TypeConfig
            attribute={attribute}
            attributes={attributes}
            disabled={save.isPending}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={changeConfig}
          />
          <form.Field name="isHidden">
            {(field) => (
              <Field orientation="horizontal">
                <Switch
                  id={`${id}-hidden`}
                  checked={field.state.value}
                  disabled={save.isPending}
                  onCheckedChange={(hidden) => field.handleChange(hidden)}
                />
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor={`${id}-hidden`}>Hide everywhere</FieldLabel>
                  {field.state.value && attribute.id === object.labelAttributeId ? (
                    <FieldDescription>
                      It&apos;s the record name: {object.labelPlural.toLowerCase()} keep using it
                      for their titles, links and pickers, but it disappears from the grid and
                      record pages. Choose another record name in the object&apos;s settings to stop
                      that.
                    </FieldDescription>
                  ) : null}
                </div>
              </Field>
            )}
          </form.Field>
          {mayAlter ? (
            <ColumnActions
              attribute={attribute}
              disabled={save.isPending}
              object={object}
              onDone={onDone}
            />
          ) : null}
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        {deleteField ? (
          <Button
            type="button"
            variant="destructive"
            className="mr-auto"
            disabled={save.isPending}
            onClick={() => {
              void deleteField();
            }}
          >
            Delete field
          </Button>
        ) : null}
        {footerError ? <FieldError className="mr-auto">{footerError}</FieldError> : null}
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      </SheetFooter>
    </form>
  );
};

interface FieldEditorSheetProps {
  attribute: Attribute | null;
  attributes: Attribute[];
  object: CrmObject;
  onClose: () => void;
}

export const FieldEditorSheet = ({
  attribute,
  attributes,
  object,
  onClose,
}: FieldEditorSheetProps) => {
  const save = useSaveField();

  const finish = () => {
    save.reset();
    onClose();
  };

  const close = busyClose({ busy: save.isPending, onClose: finish });

  return (
    <Sheet open={attribute !== null} {...close.root}>
      <SheetContent className="w-full gap-0 sm:max-w-md" {...close.content}>
        {attribute ? (
          <FieldSettingsForm
            key={attribute.id}
            attribute={attribute}
            attributes={attributes}
            object={object}
            onDone={finish}
            save={save}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

interface NewFieldDraft {
  label: string;
  name: string;
  type: AttributeType;
}

const NEW_FIELD: NewFieldDraft = { label: "", name: "", type: "text" };

const newColumnConfig = (config: AttributeConfigInput) => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
  reference: config.reference,
});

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

const AddFieldForm = ({
  attributes,
  object,
  onDone,
  schemaChange,
}: {
  attributes: Attribute[];
  object: CrmObject;
  onDone: () => void;
  schemaChange: ReturnType<typeof useSchemaChange>;
}) => {
  const typeOptions = appRegistry.fieldTypes
    .filter((fieldType) => fieldType.declaration.offered !== false)
    .map((fieldType) => ({ label: fieldType.declaration.label, value: fieldType.type }));

  const [config, setConfig] = useState<AttributeConfigInput>({});

  const form = useAppForm({
    defaultValues: NEW_FIELD,
    onSubmit: async ({ meta: { preview } }) => {
      if (preview.kind !== "ready") {
        return;
      }

      const outcome = await schemaChange.apply(preview);

      switch (outcome.kind) {
        case "applied": {
          const labels = outcome.result.attributes.map((attribute) => attribute.label);
          toast.success(`${labels.join(", ")} added to ${object.labelPlural}`);
          break;
        }

        case "ran": {
          toast.warning(outcome.message);
          break;
        }

        case "refused": {
          return;
        }

        default: {
          return outcome satisfies never;
        }
      }

      onDone();
    },
    onSubmitMeta: NOTHING_PREVIEWED,
  });

  const draft = useStore(form.store, (state) => state.values);
  const fieldType = appRegistry.fieldType(draft.type);

  const problem =
    takenNameError(object, attributes, null, draft.label) ?? configError(fieldType, config, true);

  const column = newColumnOf(draft, config, problem);

  const preview = useSchemaPreview(
    column === null ? null : { columns: [column], target: { kind: "object", object: object.id } },
  );

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit({ preview });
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
              <field.TextField
                label="Name"
                autoFocus
                maxLength={80}
                placeholder="Deal stage"
                disabled={schemaChange.applying}
              />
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
                disabled={schemaChange.applying}
              />
            )}
          </form.AppField>
          <form.AppField name="type" listeners={{ onChange: () => setConfig({}) }}>
            {(field) => (
              <field.SelectField
                label="Type"
                options={typeOptions}
                disabled={schemaChange.applying}
              />
            )}
          </form.AppField>
          <TypeConfig
            attribute={null}
            attributes={attributes}
            disabled={schemaChange.applying}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={setConfig}
          />
          <SchemaPreviewPanel preview={preview} />
        </FieldGroup>
      </div>
      <SheetFooter className="flex-row items-center justify-end border-t">
        <FieldError className="mr-auto">{schemaChange.refusalOf(preview)}</FieldError>
        <Button type="submit" disabled={preview.kind !== "ready"} loading={schemaChange.applying}>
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

export const AddFieldSheet = ({ attributes, object, onOpenChange, open }: AddFieldSheetProps) => {
  const schemaChange = useSchemaChange();

  const finish = () => {
    schemaChange.reset();
    onOpenChange(false);
  };

  const close = busyClose({ busy: schemaChange.applying, onClose: finish });

  return (
    <Sheet open={open} {...close.root}>
      <SheetContent className="w-full gap-0 sm:max-w-md" {...close.content}>
        {open ? (
          <AddFieldForm
            attributes={attributes}
            object={object}
            onDone={finish}
            schemaChange={schemaChange}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
