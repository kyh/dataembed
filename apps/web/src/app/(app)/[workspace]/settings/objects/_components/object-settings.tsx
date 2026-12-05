"use client";

import { refusalReasonOf } from "@repo/contract/error-data";
import type { Field } from "@repo/contract/field/field-schema";
import { fieldDeleteProblem } from "@repo/contract/field/field-schema";
import { objectIconSchema } from "@repo/contract/icon";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { keylessMessage, updateObjectInput } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import {
  OBJECT_TAB_PARAM,
  objectHref,
  objectSettingsHref,
  settingsHref,
} from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button, buttonVariants } from "@repo/ui/components/button";
import {
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  Field as FormField,
} from "@repo/ui/components/field";
import { showsError } from "@repo/ui/components/form/bound-field";
import { Icon } from "@repo/ui/components/icon";
import { Input } from "@repo/ui/components/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useAppForm } from "@repo/ui/lib/form";
import { useSelector } from "@tanstack/react-form";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { PencilIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";

import { ObjectFlags } from "#/app/(app)/[workspace]/settings/_components/object-flags.tsx";
import { ObjectVisibilitySwitch } from "#/app/(app)/[workspace]/settings/_components/object-visibility-switch.tsx";
import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { FieldEditorSheet } from "#/components/fields/field-editor-sheet.tsx";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { Flag } from "#/components/settings/flag.tsx";
import { inOrder } from "#/components/settings/in-order.ts";
import { ReorderArrows } from "#/components/settings/reorder.tsx";
import { SettingsBackLink, SettingsPage } from "#/components/settings/settings-page.tsx";
import { showError } from "#/lib/show-error.ts";
import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { IconPicker } from "./icon-picker.tsx";
import { ObjectCodeTab } from "./object-code-tab.tsx";
import { ObjectStructure } from "./object-structure.tsx";
import { RecordKeyForm } from "./record-key-form.tsx";

const OBJECT_TABS = [
  { id: "settings", label: "Settings" },
  { id: "structure", label: "Structure" },
  { id: "code", label: "Code" },
] as const;

type ObjectTab = (typeof OBJECT_TABS)[number]["id"];

const objectTabOf = (value: string | null) =>
  OBJECT_TABS.find((candidate) => candidate.id === value)?.id ?? ("settings" satisfies ObjectTab);

const showTab = (id: string) => {
  const params = new URLSearchParams(window.location.search);
  params.set(OBJECT_TAB_PARAM, id);
  window.history.replaceState(null, "", `?${params.toString()}`);
};

const LABEL_TYPES = new Set(["text", "email", "url", "phone", "number"]);

const candidateLabel = (field: Field) => (field.hidden ? `${field.label} (hidden)` : field.label);

const pluralName = contractRule(updateObjectInput.shape.labelPlural, "Enter a name.");
const singularName = contractRule(updateObjectInput.shape.labelSingular, "Enter a name.");

interface ObjectDraft {
  description: string;
  icon: string;
  labelFieldId: string | null;
  plural: string;
  singular: string;
}

const draftOf = (object: CrmObject) =>
  ({
    description: object.description ?? "",
    icon: object.icon,
    labelFieldId: object.labelFieldId,
    plural: object.labelPlural,
    singular: object.labelSingular,
  }) satisfies ObjectDraft;

const draftKeyOf = (object: CrmObject) => JSON.stringify(draftOf(object));

const changesOf = (draft: ObjectDraft, object: CrmObject) => {
  const description = draft.description.trim() === "" ? null : draft.description.trim();
  const plural = draft.plural.trim();
  const singular = draft.singular.trim();

  return {
    description: description === object.description ? undefined : description,
    icon: draft.icon === object.icon ? undefined : objectIconSchema.safeParse(draft.icon).data,
    labelField: draft.labelFieldId === object.labelFieldId ? undefined : draft.labelFieldId,
    labelPlural: plural === object.labelPlural ? undefined : plural,
    labelSingular: singular === object.labelSingular ? undefined : singular,
  };
};

const GeneralForm = ({ fields, object }: { fields: Field[]; object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const id = useId();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const router = useRouter();
  const offerUndo = useUndo();

  const update = useMutation(
    orpc.objects.update.mutationOptions({
      meta: { errorToast: false },
      onError: (error) => {
        if (refusalReasonOf(error) !== "name-taken") {
          showError(error);
        }
      },
      onSuccess: ({ activityIds, object: saved }) => {
        offerUndo("Object saved", activityIds);

        if (saved.slug !== object.slug) {
          router.replace(objectSettingsHref(workspace, saved.slug));
        }
      },
    }),
  );

  const form = useAppForm({
    defaultValues: draftOf(object),
    onSubmit: ({ formApi, value }) => {
      update.mutate(
        { ...changesOf(value, object), object: object.id, workspace },
        {
          onSuccess: ({ object: saved }) => {
            formApi.reset(draftOf(saved), { keepDefaultValues: true });
          },
        },
      );
    },
  });

  const labelCandidates = fields
    .filter(
      (field) => LABEL_TYPES.has(field.type) && (!field.hidden || field.id === object.labelFieldId),
    )
    .map((field) => ({ label: candidateLabel(field), value: field.id }));

  const plural = useSelector(form.store, (state) => state.values.plural);

  const taken = objects.data?.objects.find(
    (other) => other.id !== object.id && nameKey(other.labelPlural) === nameKey(plural),
  );

  return (
    <form
      className="flex flex-col gap-4 rounded-card border bg-fill-hover p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <form.Field name="plural" validators={{ onChange: pluralName }}>
            {(field) => {
              const isInvalid = taken !== undefined || showsError(field.state.meta);

              return (
                <FormField data-invalid={isInvalid}>
                  <FieldLabel htmlFor={`${id}-plural`}>Name (plural)</FieldLabel>
                  <div className="flex gap-2">
                    <form.Field name="icon">
                      {(iconField) => (
                        <IconPicker
                          value={iconField.state.value}
                          onChange={(icon) => {
                            iconField.handleChange(icon);
                          }}
                        />
                      )}
                    </form.Field>
                    <Input
                      id={`${id}-plural`}
                      name={field.name}
                      value={field.state.value}
                      maxLength={80}
                      aria-invalid={isInvalid}
                      onBlur={field.handleBlur}
                      onChange={(event) => {
                        field.handleChange(event.target.value);
                      }}
                    />
                  </div>
                  {taken ? (
                    <FieldError>
                      This workspace already has an object called “{taken.labelPlural}”.
                    </FieldError>
                  ) : (
                    <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                  )}
                </FormField>
              );
            }}
          </form.Field>
          <form.AppField name="singular" validators={{ onChange: singularName }}>
            {(field) => <field.TextField label="One record is a…" maxLength={80} />}
          </form.AppField>
        </div>
        <form.AppField name="description">
          {(field) => (
            <field.TextField
              label="Description"
              maxLength={500}
              placeholder="What these records are, for teammates and agents"
            />
          )}
        </form.AppField>
        <form.AppField name="labelFieldId">
          {(field) => (
            <field.SelectField
              label="Record name"
              options={labelCandidates}
              placeholder="Choose a field"
              description="The field that names a record on its page, in links and in pickers."
              triggerClassName="sm:w-72"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <div className="flex justify-end">
        <form.Subscribe selector={(state) => state.isDefaultValue || !state.canSubmit}>
          {(unsaveable) => (
            <Button
              type="submit"
              size="sm"
              disabled={unsaveable || taken !== undefined}
              loading={update.isPending}
            >
              Save changes
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};

const VisibilityForm = ({ object }: { object: CrmObject }) => {
  const id = useId();

  return (
    <FormField orientation="horizontal" className="rounded-card border bg-fill-hover p-4">
      <ObjectVisibilitySwitch id={id} object={object} />
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={id}>Show in the sidebar, home and search</FieldLabel>
        <FieldDescription>
          Hide a table nobody needs to browse: it stays readable and writable, here and for agents.
        </FieldDescription>
      </div>
    </FormField>
  );
};

const FieldTypeName = ({ type }: { type: string }) => {
  const declaration = appRegistry.fieldType(type)?.declaration;

  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Icon name={declaration?.icon} className="size-3.5" />
      {declaration?.label ?? type}
    </span>
  );
};

const FieldsTable = ({ fields, object }: { fields: Field[]; object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const offerUndo = useUndo();
  const reorder = useMutation(orpc.fields.reorder.mutationOptions());
  const stored = fields.toSorted((a, b) => a.position - b.position);

  const ordered = reorder.isPending ? inOrder(stored, reorder.variables.fields) : stored;

  const ids = ordered.map((field) => field.id);

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">Fields</h3>
        <p className="text-xs text-muted-foreground">
          Columns of the table: add one with + in its header, or in its database.
        </p>
      </div>
      <div className="relative min-w-0 overflow-x-auto rounded-card border bg-fill-hover">
        <table className="w-full min-w-xl text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-16 px-3 py-2 font-medium">
                <span className="sr-only">Order</span>
              </th>
              <th className="px-3 py-2 font-medium">Field</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Stored in</th>
              <th className="px-3 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {ordered.map((field, index) => (
              <tr key={field.id} className={cn(field.hidden && "text-muted-foreground")}>
                <td className="px-3 py-1.5">
                  <ReorderArrows
                    ids={ids}
                    index={index}
                    label={field.label}
                    onMove={(order) => {
                      reorder.mutate(
                        { fields: order, object: object.id, workspace },
                        {
                          onSuccess: ({ activityIds }) => {
                            offerUndo("Fields reordered", activityIds);
                          },
                        },
                      );
                    }}
                    pending={reorder.isPending}
                  />
                </td>
                <td className="px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{field.label}</span>
                    {field.id === object.labelFieldId ? <Flag>Name</Flag> : null}
                    {field.isPrimaryKey ? <Flag>Key</Flag> : null}
                    {field.readOnly ? <Flag>Read-only</Flag> : null}
                    {field.hidden ? <Flag>Hidden</Flag> : null}
                    {field.missing ? <Flag tone="warn">Missing in source</Flag> : null}
                  </div>
                  {field.description !== null && field.description !== "" ? (
                    <p className="max-w-md truncate text-xs text-muted-foreground">
                      {field.description}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-1.5">
                  <FieldTypeName type={field.type} />
                </td>
                <td className="px-3 py-1.5 text-xs text-muted-foreground">
                  <span className="font-mono">
                    {field.sourceColumn} · {field.sourceType}
                    {field.isArray ? "[]" : ""}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={`Edit ${field.label}`}
                    onClick={() => {
                      setEditingFieldId(field.id);
                    }}
                  >
                    <PencilIcon />
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FieldEditorSheet
        fieldId={editingFieldId}
        onClose={() => {
          setEditingFieldId(null);
        }}
        fields={fields}
        object={object}
      />
    </section>
  );
};

export const ObjectSettings = ({ slug }: { slug: string }) => {
  const workspace = useWorkspaceSlug();

  const detail = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  const mayDeleteFields = useMayCall(["fields", "delete"]);
  const maySetKey = useMayCall(["objects", "setKey"]);
  const mayHide = useMayCall(["objects", "update"]);
  const { fields, object } = detail.data;
  const tab = objectTabOf(useSearchParams().get(OBJECT_TAB_PARAM));

  return (
    <SettingsPage
      title={
        <span className="flex items-center gap-2">
          <SettingsBackLink href={settingsHref(workspace, "objects")} label="All objects" />
          <Icon name={object.icon} className="size-4" />
          {object.labelPlural}
          <ObjectFlags object={object} />
        </span>
      }
      description={
        object.missing
          ? `The table ${object.sourceSchema}.${object.sourceTable} is gone from its database: its records show again once a sync finds it.`
          : `The table ${object.sourceSchema}.${object.sourceTable}.`
      }
      actions={
        <Link
          href={objectHref(workspace, object.slug)}
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          Open records
        </Link>
      }
    >
      {maySetKey && object.keyColumns === null ? (
        <RecordKeyForm object={object} fields={fields} />
      ) : null}
      {!maySetKey && object.keyColumns === null ? (
        <AdminOnlyNote>{keylessMessage(object)}</AdminOnlyNote>
      ) : null}
      <Tabs
        value={tab}
        onValueChange={(next: string) => {
          showTab(next);
        }}
        className="min-w-0 gap-4"
      >
        <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
          {OBJECT_TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id} className="flex-none">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="settings" className="flex min-w-0 flex-col gap-6">
          <GeneralForm key={draftKeyOf(object)} object={object} fields={fields} />
          {mayHide ? <VisibilityForm object={object} /> : null}
          <FieldsTable object={object} fields={fields} />
          {!mayDeleteFields && fields.some((field) => fieldDeleteProblem(field) === null) ? (
            <AdminOnlyNote>
              Only workspace admins can delete a field whose column is gone.
            </AdminOnlyNote>
          ) : null}
        </TabsContent>
        <TabsContent value="structure" className="min-w-0">
          <ObjectStructure object={object} fields={fields} />
        </TabsContent>
        <TabsContent value="code" className="min-w-0">
          <ObjectCodeTab object={object} fields={fields} />
        </TabsContent>
      </Tabs>
    </SettingsPage>
  );
};
