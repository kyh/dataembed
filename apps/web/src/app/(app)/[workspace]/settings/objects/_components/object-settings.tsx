"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { PencilIcon } from "lucide-react";
import { useStore } from "@tanstack/react-form";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@repo/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { showsError } from "@repo/ui/components/form/bound-field";
import { Icon } from "@repo/ui/components/icon";
import { Input } from "@repo/ui/components/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { attributeDeleteProblem } from "@repo/contract/crm/attribute-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { keylessMessage, updateObjectInput } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import {
  OBJECT_TAB_PARAM,
  objectHref,
  objectSettingsHref,
  settingsHref,
} from "@repo/contract/workspace/workspace-paths";
import { objectIconSchema } from "@repo/contract/icon";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { contractRule } from "@/components/forms/contract-rule";
import { FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { Flag } from "@/components/settings/flag";
import { inOrder, ReorderArrows } from "@/components/settings/reorder";
import { SettingsBackLink, SettingsSection } from "@/components/settings/settings-nav";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { IconPicker } from "./icon-picker";
import { ObjectCodePanel } from "./object-code-panel";
import { ObjectStructure } from "./object-structure";
import { ObjectFlags } from "@/app/(app)/[workspace]/settings/_components/object-flags";
import { ObjectVisibilitySwitch } from "@/app/(app)/[workspace]/settings/_components/object-visibility-switch";
import { RecordKeyForm } from "./record-key-form";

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

const candidateLabel = (attribute: Attribute) =>
  attribute.isHidden ? `${attribute.label} (hidden)` : attribute.label;

const pluralName = contractRule(updateObjectInput.shape.labelPlural, "Enter a name.");
const singularName = contractRule(updateObjectInput.shape.labelSingular, "Enter a name.");

interface ObjectDraft {
  description: string;
  icon: string;
  labelAttributeId: string | null;
  plural: string;
  singular: string;
}

const draftOf = (object: CrmObject) =>
  ({
    description: object.description ?? "",
    icon: object.icon,
    labelAttributeId: object.labelAttributeId,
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
    labelAttribute:
      draft.labelAttributeId === object.labelAttributeId ? undefined : draft.labelAttributeId,
    labelPlural: plural === object.labelPlural ? undefined : plural,
    labelSingular: singular === object.labelSingular ? undefined : singular,
  };
};

const GeneralForm = ({ attributes, object }: { attributes: Attribute[]; object: CrmObject }) => {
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

  const labelCandidates = attributes
    .filter(
      (attribute) =>
        LABEL_TYPES.has(attribute.type) &&
        (!attribute.isHidden || attribute.id === object.labelAttributeId),
    )
    .map((attribute) => ({ label: candidateLabel(attribute), value: attribute.id }));

  const plural = useStore(form.store, (state) => state.values.plural);

  const taken = objects.data?.objects.find(
    (other) => other.id !== object.id && nameKey(other.labelPlural) === nameKey(plural),
  );

  return (
    <form
      className="flex flex-col gap-4 rounded-lg border p-4"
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
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={`${id}-plural`}>Name (plural)</FieldLabel>
                  <div className="flex gap-2">
                    <form.Field name="icon">
                      {(iconField) => (
                        <IconPicker
                          value={iconField.state.value}
                          onChange={(icon) => iconField.handleChange(icon)}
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
                      onChange={(event) => field.handleChange(event.target.value)}
                    />
                  </div>
                  {taken ? (
                    <FieldError>
                      This workspace already has an object called “{taken.labelPlural}”.
                    </FieldError>
                  ) : (
                    <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                  )}
                </Field>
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
        <form.AppField name="labelAttributeId">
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
    <Field orientation="horizontal" className="rounded-lg border p-4">
      <ObjectVisibilitySwitch id={id} object={object} />
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={id}>Show in the sidebar, home and search</FieldLabel>
        <FieldDescription>
          Hide a table nobody needs to browse: it stays readable and writable, here and for agents.
        </FieldDescription>
      </div>
    </Field>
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

const FieldsTable = ({ attributes, object }: { attributes: Attribute[]; object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const [editing, setEditing] = useState<Attribute | null>(null);
  const offerUndo = useUndo();
  const reorder = useMutation(orpc.attributes.reorder.mutationOptions());
  const stored = attributes.toSorted((a, b) => a.position - b.position);

  const ordered =
    reorder.isPending && reorder.variables ? inOrder(stored, reorder.variables.attributes) : stored;

  const ids = ordered.map((attribute) => attribute.id);

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold">Fields</h3>
        <p className="text-xs text-muted-foreground">
          Columns of the table: add one with + in its header, or in its database.
        </p>
      </div>
      <div className="relative min-w-0 overflow-x-auto rounded-lg border">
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
            {ordered.map((attribute, index) => (
              <tr key={attribute.id} className={cn(attribute.isHidden && "text-muted-foreground")}>
                <td className="px-3 py-1.5">
                  <ReorderArrows
                    ids={ids}
                    index={index}
                    label={attribute.label}
                    onMove={(order) =>
                      reorder.mutate(
                        { attributes: order, object: object.id, workspace },
                        {
                          onSuccess: ({ activityIds }) =>
                            offerUndo("Fields reordered", activityIds),
                        },
                      )
                    }
                    pending={reorder.isPending}
                  />
                </td>
                <td className="px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{attribute.label}</span>
                    {attribute.id === object.labelAttributeId ? <Flag>Name</Flag> : null}
                    {attribute.isPrimaryKey ? <Flag>Key</Flag> : null}
                    {attribute.isReadOnly ? <Flag>Read-only</Flag> : null}
                    {attribute.isHidden ? <Flag>Hidden</Flag> : null}
                    {attribute.drift === "missing" ? (
                      <Flag tone="warn">Missing in source</Flag>
                    ) : null}
                  </div>
                  {attribute.description ? (
                    <p className="max-w-md truncate text-xs text-muted-foreground">
                      {attribute.description}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-1.5">
                  <FieldTypeName type={attribute.type} />
                </td>
                <td className="px-3 py-1.5 text-xs text-muted-foreground">
                  <span className="font-mono">
                    {attribute.columnName} · {attribute.sourceType}
                    {attribute.isArray ? "[]" : ""}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={`Edit ${attribute.label}`}
                    onClick={() => setEditing(attribute)}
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
        attribute={editing}
        onClose={() => setEditing(null)}
        attributes={attributes}
        object={object}
      />
    </section>
  );
};

export const ObjectSettings = ({ slug }: { slug: string }) => {
  const workspace = useWorkspaceSlug();

  const schema = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  const mayDeleteFields = useMayCall(["attributes", "delete"]);
  const maySetKey = useMayCall(["objects", "setKey"]);
  const mayHide = useMayCall(["objects", "update"]);
  const { attributes, object } = schema.data;
  const tab = objectTabOf(useSearchParams().get(OBJECT_TAB_PARAM));

  return (
    <SettingsSection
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
      {maySetKey && object.primaryKey === null ? (
        <RecordKeyForm object={object} attributes={attributes} />
      ) : null}
      {!maySetKey && object.primaryKey === null ? (
        <AdminOnlyNote>{keylessMessage(object)}</AdminOnlyNote>
      ) : null}
      <Tabs value={tab} onValueChange={(next: string) => showTab(next)} className="min-w-0 gap-4">
        <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
          {OBJECT_TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id} className="flex-none">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="settings" className="flex min-w-0 flex-col gap-6">
          <GeneralForm key={draftKeyOf(object)} object={object} attributes={attributes} />
          {mayHide ? <VisibilityForm object={object} /> : null}
          <FieldsTable object={object} attributes={attributes} />
          {!mayDeleteFields &&
          attributes.some((attribute) => attributeDeleteProblem(attribute) === null) ? (
            <AdminOnlyNote>
              Only workspace admins can delete a field whose column is gone.
            </AdminOnlyNote>
          ) : null}
        </TabsContent>
        <TabsContent value="structure" className="min-w-0">
          <ObjectStructure object={object} attributes={attributes} />
        </TabsContent>
        <TabsContent value="code" className="min-w-0">
          <ObjectCodePanel object={object} attributes={attributes} />
        </TabsContent>
      </Tabs>
    </SettingsSection>
  );
};
