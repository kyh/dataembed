"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  EyeOffIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useStore } from "@tanstack/react-form";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button, buttonVariants } from "@repo/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { Input } from "@repo/ui/components/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { toFieldErrors } from "@repo/ui/lib/field-errors";
import { useAppForm } from "@repo/ui/lib/form";
import { cn } from "cn";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { attributeDeleteProblem } from "@repo/contract/crm/attribute-schema";
import { refusalReasonOf } from "@repo/contract/error-data";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { updateObjectInput } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import {
  objectHref,
  objectSettingsHref,
  settingsHref,
} from "@repo/contract/workspace/workspace-paths";
import type { ObjectIconName } from "@repo/contract/icon";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { contractRule } from "@/components/forms/contract-rule";
import { FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { useDeleteAttribute } from "@/components/fields/use-attribute-mutations";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { Flag } from "@/components/settings/flag";
import { SettingsBackLink, SettingsSection } from "@/components/settings/settings-nav";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { IconPicker } from "./icon-picker";
import { ObjectFlags } from "./object-flags";
import { ObjectVisibilitySwitch } from "./object-visibility-switch";
import { RecordKeyForm } from "./record-key-form";

/** Types whose value can name a record (the label field). */
const LABEL_TYPES = new Set(["text", "email", "url", "phone", "number"]);

/** A record-name choice; a hidden field (still the name) says so. */
const candidateLabel = (attribute: Attribute) =>
  attribute.isHidden ? `${attribute.label} (hidden)` : attribute.label;

const pluralName = contractRule(updateObjectInput.shape.labelPlural, "Enter a name.");
const singularName = contractRule(updateObjectInput.shape.labelSingular, "Enter a name.");

interface ObjectDraft {
  description: string;
  /** An icon picked here; until then the form shows the stored one. */
  icon: ObjectIconName | undefined;
  labelAttributeId: string | null;
  plural: string;
  singular: string;
}

const GeneralForm = ({ attributes, object }: { attributes: Attribute[]; object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const id = useId();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const router = useRouter();
  const offerUndo = useUndo();
  // Pending until the page reads the saved object, which the form compares its fields with.
  const update = useMutation(
    orpc.objects.update.mutationOptions({
      // A name another tab or an agent took after the page read the names: once its
      // `invalidates` lands, the form says so next to the name. Any other failure is a toast.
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
  const defaultValues: ObjectDraft = {
    description: object.description ?? "",
    icon: undefined,
    labelAttributeId: object.labelAttributeId,
    plural: object.labelPlural,
    singular: object.labelSingular,
  };
  const form = useAppForm({
    defaultValues,
    onSubmit: ({ value }) => {
      update.mutate({
        description: value.description.trim() === "" ? null : value.description.trim(),
        icon: value.icon,
        labelAttribute: value.labelAttributeId,
        labelPlural: value.plural.trim(),
        labelSingular: value.singular.trim(),
        object: object.id,
        workspace,
      });
    },
  });
  // The current record-name field always stays listed (marked when hidden), so the select never
  // falls back to showing its raw id.
  const labelCandidates = attributes
    .filter(
      (attribute) =>
        LABEL_TYPES.has(attribute.type) &&
        (!attribute.isHidden || attribute.id === object.labelAttributeId),
    )
    .map((attribute) => ({ label: candidateLabel(attribute), value: attribute.id }));
  // Object names can't repeat in a workspace (whatever their case): said before the server does,
  // and again once a refused save has read the name that took it.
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
              const isInvalid =
                taken !== undefined || (field.state.meta.isTouched && !field.state.meta.isValid);
              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={`${id}-plural`}>Name (plural)</FieldLabel>
                  <div className="flex gap-2">
                    <form.Field name="icon">
                      {(iconField) => (
                        <IconPicker
                          value={iconField.state.value ?? object.icon}
                          onChange={(icon) =>
                            iconField.handleChange(icon === object.icon ? undefined : icon)
                          }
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

/** A field's type as its plugin names it; the stored id for a type this build lacks. */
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
  const deleteFor = useDeleteAttribute();
  const workspace = useWorkspaceSlug();
  const [editing, setEditing] = useState<Attribute | null>(null);
  const ordered = attributes.toSorted((a, b) => a.position - b.position);

  const reorder = useMutation(
    orpc.attributes.reorder.mutationOptions({
      meta: { errorToast: false },
      // A move names every field the page shows: refused (`list-changed`) when a field
      // was added or deleted elsewhere since. The arrows wait for the order the move (or its
      // refusal) left, read again: the next move starts from it.
      onError: (error) => {
        showError(
          refusalReasonOf(error) === "list-changed"
            ? "The fields changed in the meantime. Try again."
            : error,
        );
      },
    }),
  );
  const move = (index: number, delta: number) => {
    const target = index + delta;
    const ids = ordered.map((attribute) => attribute.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined || target < 0 || target > ids.length) {
      return;
    }
    ids.splice(target, 0, moved);
    reorder.mutate({ attributes: ids, object: object.id, workspace });
  };
  const updateAttribute = useMutation(orpc.attributes.update.mutationOptions());
  const setHidden = (attribute: Attribute, isHidden: boolean) =>
    updateAttribute.mutate({ attribute: attribute.id, isHidden, object: object.id, workspace });
  const toggleHidden = (attribute: Attribute) => {
    if (attribute.isHidden || attribute.id !== object.labelAttributeId) {
      setHidden(attribute, !attribute.isHidden);
      return;
    }
    alertDialog.open(`Hide “${attribute.label}”?`, {
      action: { label: "Hide field", onClick: () => setHidden(attribute, true) },
      description: `It's the record name: ${object.labelPlural.toLowerCase()} keep using it for their titles, links and pickers, but it disappears from the grid and record pages. Choose another record name above to stop that.`,
    });
  };

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Fields</h3>
          <p className="text-xs text-muted-foreground">
            Columns of the table: add one with + in its header, or in its database.
          </p>
        </div>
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
            {ordered.map((attribute, index) => {
              const remove = deleteFor(attribute);
              return (
                <tr
                  key={attribute.id}
                  className={cn(attribute.isHidden && "text-muted-foreground")}
                >
                  <td className="px-3 py-1.5">
                    <div className="flex">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${attribute.label} up`}
                        disabled={index === 0 || reorder.isPending}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${attribute.label} down`}
                        disabled={index === ordered.length - 1 || reorder.isPending}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                    </div>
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
                  <td className="px-3 py-1.5">
                    <div className="flex justify-end gap-0.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Edit ${attribute.label}`}
                              onClick={() => setEditing(attribute)}
                            />
                          }
                        >
                          <PencilIcon />
                        </TooltipTrigger>
                        <TooltipContent>Edit</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={
                                attribute.isHidden
                                  ? `Show ${attribute.label}`
                                  : `Hide ${attribute.label}`
                              }
                              onClick={() => toggleHidden(attribute)}
                            />
                          }
                        >
                          {attribute.isHidden ? <EyeIcon /> : <EyeOffIcon />}
                        </TooltipTrigger>
                        <TooltipContent>
                          {attribute.isHidden ? "Show everywhere" : "Hide everywhere"}
                        </TooltipContent>
                      </Tooltip>
                      {remove ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Delete ${attribute.label}`}
                                onClick={remove}
                              />
                            }
                          >
                            <Trash2Icon />
                          </TooltipTrigger>
                          <TooltipContent>Delete</TooltipContent>
                        </Tooltip>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <FieldEditorSheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
          }
        }}
        attribute={editing}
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
  const isAdmin = useIsWorkspaceAdmin();
  const { attributes, object } = schema.data;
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
      <GeneralForm key={JSON.stringify(object)} object={object} attributes={attributes} />
      {isAdmin ? <VisibilityForm object={object} /> : null}
      <FieldsTable object={object} attributes={attributes} />
      {!mayDeleteFields &&
      attributes.some((attribute) => attributeDeleteProblem(attribute) === null) ? (
        <AdminOnlyNote>
          Only workspace admins can delete a field whose column is gone.
        </AdminOnlyNote>
      ) : null}
    </SettingsSection>
  );
};
