"use client";

import type { Field, FieldConfigInput, FieldType } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { updateFieldInput } from "@repo/contract/object/object-schema";
import {
  columnNameSchema,
  newColumnSchema,
  toSqlName,
} from "@repo/contract/schema/schema-change-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { Button } from "@repo/ui/components/button";
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  Field as FormField,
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
import { Switch } from "@repo/ui/components/switch";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { createElement, useId, useState } from "react";
import { toast } from "sonner";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useDeleteField } from "#/components/fields/use-delete-field.ts";
import { RenameColumnButton, RetypeColumnButton } from "#/components/schema/alter-dialogs.tsx";
import { AlterButton, useMayAlter } from "#/components/schema/schema-alter.tsx";
import { NOTHING_PREVIEWED } from "#/components/schema/schema-change-state.ts";
import {
  SchemaPreviewPanel,
  useSchemaChange,
  useSchemaPreview,
} from "#/components/schema/schema-change.tsx";
import { orpc } from "#/orpc/client.ts";
import type { ClientFieldType } from "#/plugin-host/registry.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

const draftConfigOf = (field: Field) => {
  const { reference, ...parts } = field.config;

  return reference ? { ...parts, reference: { targetObject: reference.targetObjectId } } : parts;
};

const patchOf = (config: FieldConfigInput) => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
});

const configError = (
  fieldType: ClientFieldType | null,
  config: FieldConfigInput,
  creating: boolean,
) => fieldType?.binding.validateConfig?.(config, { creating }) ?? null;

const TypeConfig = ({
  field,
  fields,
  disabled,
  fieldType,
  object,
  onChange,
  value,
}: {
  field: Field | null;
  fields: Field[];
  disabled: boolean;
  fieldType: ClientFieldType | null;
  object: CrmObject;
  onChange: (next: FieldConfigInput) => void;
  value: FieldConfigInput;
}) => {
  const ConfigForm = fieldType?.binding.ConfigForm;

  return ConfigForm
    ? createElement(ConfigForm, { field, fields, disabled, object, onChange, value })
    : null;
};

const fieldLabel = updateFieldInput.shape.label;

const takenNameError = (
  object: CrmObject,
  fields: readonly Field[],
  field: Field | null,
  label: string,
) => {
  const taken =
    label.trim() === ""
      ? undefined
      : fields.find((other) => other.id !== field?.id && nameKey(other.label) === nameKey(label));

  return taken ? `${object.labelPlural} already has a field called “${taken.label}”.` : null;
};

const TypeHeading = ({ fieldType, type }: { fieldType: ClientFieldType | null; type: string }) => (
  <SheetDescription className="flex items-center gap-1.5">
    <Icon name={fieldType?.declaration.icon} className="size-3.5" />
    {fieldType?.declaration.label ?? type}
  </SheetDescription>
);

const ColumnActions = ({
  field,
  disabled,
  object,
  onDone,
}: {
  field: Field;
  disabled: boolean;
  object: CrmObject;
  onDone: () => void;
}) => {
  const column = field.sourceColumn;
  const table = `${object.sourceSchema}.${object.sourceTable}`;

  return (
    <section aria-labelledby={`column-${field.id}`} className="flex flex-col gap-2 border-t pt-4">
      <div>
        <h3 id={`column-${field.id}`} className="text-sm font-medium">
          Column
        </h3>
        <p className="text-xs text-muted-foreground">
          <code className="font-mono">{column}</code> in {table}: {field.sourceType}
          {field.isArray ? "[]" : ""}, {field.nullable ? "nullable" : "required"}. Changes here
          change the database, and nothing undoes them.
        </p>
      </div>
      <fieldset disabled={disabled} className="flex flex-wrap gap-2">
        <RenameColumnButton column={column} object={object} onDone={onDone} />
        <RetypeColumnButton column={field} object={object} onDone={onDone} />
        <AlterButton
          label={field.nullable ? "Make required" : "Allow empty"}
          object={object}
          ops={[{ column, nullable: !field.nullable, op: "setNullable" }]}
          title={field.nullable ? `Make ${column} required` : `Let ${column} be empty`}
          confirm={field.nullable ? "Make required" : "Allow empty"}
          description={
            field.nullable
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
  useMutation(orpc.fields.update.mutationOptions({ meta: { errorToast: false } }));

interface FieldSettingsFormProps {
  editing: Field;
  fields: Field[];
  object: CrmObject;
  onDone: () => void;
  save: ReturnType<typeof useSaveField>;
}

const FieldSettingsForm = ({ editing, fields, object, onDone, save }: FieldSettingsFormProps) => {
  const workspace = useWorkspaceSlug();
  const id = useId();
  const offerUndo = useUndo();
  const confirmDelete = useDeleteField(editing);
  const [draft, setDraft] = useState<FieldConfigInput | null>(null);
  const config = draft ?? draftConfigOf(editing);
  const { type } = editing;
  const fieldType = appRegistry.fieldType(type);
  const configProblem = configError(fieldType, config, false);

  const form = useAppForm({
    defaultValues: {
      description: editing.description ?? "",
      hidden: editing.hidden,
      label: editing.label,
    },
    listeners: {
      onChange: () => {
        save.reset();
      },
    },
    onSubmit: ({ value }) => {
      if (configProblem !== null) {
        return;
      }

      const trimmed = value.description.trim();
      const patch = draft === null ? null : patchOf(draft);

      const changed =
        patch !== null && JSON.stringify(patch) !== JSON.stringify(patchOf(draftConfigOf(editing)));

      save.mutate(
        {
          field: editing.id,
          config: changed ? patch : undefined,
          description: trimmed === "" ? null : trimmed,
          hidden: value.hidden,
          label: value.label.trim(),
          object: object.id,
          workspace,
        },
        {
          onSuccess: ({ activityIds, field: saved }) => {
            offerUndo(`${saved.label} saved`, activityIds);
            onDone();
          },
        },
      );
    },
  });

  const attempted = useSelector(form.store, (state) => state.submissionAttempts > 0);
  const footerError = (attempted ? configProblem : null) ?? save.error?.message ?? null;

  const changeConfig = (next: FieldConfigInput) => {
    save.reset();
    setDraft(next);
  };

  const mayAlter = useMayAlter(object) && hasLiveColumn(editing);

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
        <SheetTitle>Edit {editing.label}</SheetTitle>
        <TypeHeading fieldType={fieldType} type={type} />
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <FieldGroup className="gap-5">
          <form.AppField
            name="label"
            validators={{
              onChange: ({ value }) =>
                (fieldLabel.safeParse(value).success
                  ? takenNameError(object, fields, editing, value)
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
            field={editing}
            fields={fields}
            disabled={save.isPending}
            fieldType={fieldType}
            object={object}
            value={config}
            onChange={changeConfig}
          />
          <form.Field name="hidden">
            {(field) => (
              <FormField orientation="horizontal">
                <Switch
                  id={`${id}-hidden`}
                  checked={field.state.value}
                  disabled={save.isPending}
                  onCheckedChange={(hidden) => {
                    field.handleChange(hidden);
                  }}
                />
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor={`${id}-hidden`}>Hide everywhere</FieldLabel>
                  {field.state.value && editing.id === object.labelFieldId ? (
                    <FieldDescription>
                      It&apos;s the record name: {object.labelPlural.toLowerCase()} keep using it
                      for their titles, links and pickers, but it disappears from the grid and
                      record pages. Choose another record name in the object&apos;s settings to stop
                      that.
                    </FieldDescription>
                  ) : null}
                </div>
              </FormField>
            )}
          </form.Field>
          {mayAlter ? (
            <ColumnActions
              field={editing}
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
        {footerError !== null && footerError !== "" ? (
          <FieldError className="mr-auto">{footerError}</FieldError>
        ) : null}
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      </SheetFooter>
    </form>
  );
};

interface FieldEditorSheetProps {
  fieldId: string | null;
  fields: Field[];
  object: CrmObject;
  onClose: () => void;
}

export const FieldEditorSheet = ({ fieldId, fields, object, onClose }: FieldEditorSheetProps) => {
  const save = useSaveField();
  const field = fields.find((candidate) => candidate.id === fieldId) ?? null;

  const finish = () => {
    save.reset();
    onClose();
  };

  const close = busyClose({ busy: save.isPending, onClose: finish });

  return (
    <Sheet open={field !== null} {...close.root}>
      <SheetContent className="w-full gap-0 sm:max-w-md" {...close.content}>
        {field ? (
          <FieldSettingsForm
            key={field.id}
            editing={field}
            fields={fields}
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
  type: FieldType;
}

const NEW_FIELD: NewFieldDraft = { label: "", name: "", type: "text" };

const newColumnConfig = (config: FieldConfigInput) => ({
  currency: config.currency,
  max: config.max,
  options: config.options,
  reference: config.reference,
});

const newColumnOf = (draft: NewFieldDraft, config: FieldConfigInput, problem: string | null) => {
  const column = {
    config: newColumnConfig(config),
    label: draft.label.trim(),
    name: draft.name,
    type: draft.type,
  };

  return problem === null && newColumnSchema.safeParse(column).success ? column : null;
};

const AddFieldForm = ({
  fields,
  object,
  onDone,
  schemaChange,
}: {
  fields: Field[];
  object: CrmObject;
  onDone: () => void;
  schemaChange: ReturnType<typeof useSchemaChange>;
}) => {
  const typeOptions = appRegistry.fieldTypes
    .filter((fieldType) => fieldType.declaration.offered !== false)
    .map((fieldType) => ({ label: fieldType.declaration.label, value: fieldType.type }));

  const [config, setConfig] = useState<FieldConfigInput>({});

  const form = useAppForm({
    defaultValues: NEW_FIELD,
    onSubmit: async ({ meta: { preview } }) => {
      if (preview.kind !== "ready") {
        return;
      }

      const outcome = await schemaChange.apply(preview);

      switch (outcome.kind) {
        case "applied": {
          const labels = outcome.result.fields.map((field) => field.label);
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
          const exhaustive: never = outcome;
          throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
        }
      }

      onDone();
    },
    onSubmitMeta: NOTHING_PREVIEWED,
  });

  const draft = useSelector(form.store, (state) => state.values);
  const fieldType = appRegistry.fieldType(draft.type);

  const problem =
    takenNameError(object, fields, null, draft.label) ?? configError(fieldType, config, true);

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
              onChange: ({ value }) => takenNameError(object, fields, null, value) ?? undefined,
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
          <form.AppField
            name="type"
            listeners={{
              onChange: () => {
                setConfig({});
              },
            }}
          >
            {(field) => (
              <field.SelectField
                label="Type"
                options={typeOptions}
                disabled={schemaChange.applying}
              />
            )}
          </form.AppField>
          <TypeConfig
            key={draft.type}
            field={null}
            fields={fields}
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
  fields: Field[];
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

export const AddFieldSheet = ({ fields, object, onOpenChange, open }: AddFieldSheetProps) => {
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
            fields={fields}
            object={object}
            onDone={finish}
            schemaChange={schemaChange}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
