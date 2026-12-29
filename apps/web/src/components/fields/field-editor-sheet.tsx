"use client";

import type { Field, FieldConfigInput } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { updateFieldInput } from "@repo/contract/object/object-schema";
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

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useDeleteField } from "#/components/fields/use-delete-field.ts";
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

const configError = (fieldType: ClientFieldType | null, config: FieldConfigInput) =>
  fieldType?.binding.validateConfig?.(config) ?? null;

const TypeConfig = ({
  field,
  fields,
  disabled,
  fieldType,
  object,
  onChange,
  value,
}: {
  field: Field;
  fields: Field[];
  disabled: boolean;
  fieldType: ClientFieldType | null;
  object: DataObject;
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
  object: DataObject,
  fields: readonly Field[],
  field: Field,
  label: string,
) => {
  const taken =
    label.trim() === ""
      ? undefined
      : fields.find((other) => other.id !== field.id && nameKey(other.label) === nameKey(label));

  return taken ? `${object.labelPlural} already has a field called “${taken.label}”.` : null;
};

const TypeHeading = ({ fieldType, type }: { fieldType: ClientFieldType | null; type: string }) => (
  <SheetDescription className="flex items-center gap-1.5">
    <Icon name={fieldType?.declaration.icon} className="size-3.5" />
    {fieldType?.declaration.label ?? type}
  </SheetDescription>
);

const useSaveField = () =>
  useMutation(orpc.fields.update.mutationOptions({ meta: { errorToast: false } }));

interface FieldSettingsFormProps {
  editing: Field;
  fields: Field[];
  object: DataObject;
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
  const configProblem = configError(fieldType, config);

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
        </FieldGroup>
      </div>
      <SheetFooter variant="divided" className="flex-row items-center justify-end">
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
  object: DataObject;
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
