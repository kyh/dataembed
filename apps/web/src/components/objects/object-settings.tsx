"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EyeIcon,
  EyeOffIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { ORPCError } from "@orpc/client";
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
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { attributesChangedData } from "@repo/contract/error-data";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { objectIconSchema } from "@repo/contract/icon";
import { useMayCall } from "@repo/plugin-sdk/app";
import { AppIcon } from "@/components/app/app-icon";
import { ErrorState } from "@/components/app/error-state";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { useDeleteAttribute } from "@/components/fields/use-attribute-mutations";
import { usePluginCatalog } from "@/components/plugins/use-plugins";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsBackLink, SettingsSection } from "@/components/settings/settings-nav";
import { useIsWorkspaceAdmin } from "@/hooks/use-may-call";
import { typeIconOf, typeLabelOf } from "@/lib/attribute-types";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";
import { isRefusal, readsRefreshed } from "@/orpc/mutation-effects";

import { IconPicker } from "./icon-picker";
import { NAME_TAKEN_IN_FORM, settleNameForm } from "./name-taken-in-form";
import { RecordKeyForm } from "./record-key-form";

/** Types whose value can name a record (the label field). */
const LABEL_TYPES = new Set(["text", "email", "url", "phone", "number"]);

const Flag = ({ children, tone = "muted" }: { children: string; tone?: "muted" | "warn" }) => (
  <span
    className={cn(
      "inline-flex h-5 items-center rounded-md border px-1.5 text-[11px] font-medium",
      tone === "warn"
        ? "border-amber-500/40 text-amber-700 dark:text-amber-300"
        : "text-muted-foreground",
    )}
  >
    {children}
  </span>
);

/** A record-name choice; a hidden field (still the name) says so. */
const candidateLabel = (attribute: Attribute) =>
  attribute.isHidden ? `${attribute.label} (hidden)` : attribute.label;

const GeneralForm = ({ attributes, object }: { attributes: Attribute[]; object: CrmObject }) => {
  const id = useId();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: {} }));
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const [plural, setPlural] = useState(object.labelPlural);
  const [singular, setSingular] = useState(object.labelSingular);
  const [icon, setIcon] = useState(object.icon);
  const [description, setDescription] = useState(object.description ?? "");
  const [labelAttributeId, setLabelAttributeId] = useState(object.labelAttributeId);
  // Pending until the page reads the saved object, which the form compares its fields with.
  const update = useMutation(
    orpc.objects.update.mutationOptions({
      ...NAME_TAKEN_IN_FORM,
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        settleNameForm(error, client, [orpc.objects.get.key()]),
      onSuccess: ({ object: saved }) => {
        toast.success("Object saved");
        if (saved.slug !== object.slug) {
          router.replace(settingsHref(workspace, `objects/${saved.slug}`));
        }
      },
    }),
  );
  // The current record-name field always stays listed (marked when hidden), so the select never
  // falls back to showing its raw id.
  const labelCandidates = attributes.filter(
    (attribute) =>
      LABEL_TYPES.has(attribute.type) &&
      (!attribute.isHidden || attribute.id === object.labelAttributeId),
  );
  const chosenLabel = labelCandidates.find((attribute) => attribute.id === labelAttributeId);
  // Object names can't repeat in a workspace (whatever their case): said before the server does.
  const taken = objects.data?.objects.find(
    (other) => other.id !== object.id && nameKey(other.labelPlural) === nameKey(plural),
  );
  const dirty =
    plural !== object.labelPlural ||
    singular !== object.labelSingular ||
    icon !== object.icon ||
    description !== (object.description ?? "") ||
    labelAttributeId !== object.labelAttributeId;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update.mutate({
      description: description.trim() === "" ? null : description.trim(),
      // The picker offers only object icons; one it doesn't know is left as it is.
      icon: objectIconSchema.safeParse(icon).data,
      labelAttribute: labelAttributeId,
      labelPlural: plural.trim(),
      labelSingular: singular.trim(),
      object: object.id,
    });
  };

  return (
    <form className="flex flex-col gap-4 rounded-lg border p-4" onSubmit={handleSubmit}>
      <FieldGroup className="gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={taken !== undefined}>
            <FieldLabel htmlFor={`${id}-plural`}>Name (plural)</FieldLabel>
            <div className="flex gap-2">
              <IconPicker value={icon} onChange={setIcon} />
              <Input
                id={`${id}-plural`}
                value={plural}
                maxLength={80}
                onChange={(event) => setPlural(event.target.value)}
              />
            </div>
            {taken ? (
              <FieldError>
                This workspace already has an object called “{taken.labelPlural}”.
              </FieldError>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-singular`}>One record is a…</FieldLabel>
            <Input
              id={`${id}-singular`}
              value={singular}
              maxLength={80}
              onChange={(event) => setSingular(event.target.value)}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-description`}>Description</FieldLabel>
          <Input
            id={`${id}-description`}
            value={description}
            maxLength={500}
            placeholder="What these records are, for teammates and agents"
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-label`}>Record name</FieldLabel>
          <Select value={labelAttributeId} onValueChange={setLabelAttributeId}>
            <SelectTrigger id={`${id}-label`} className="w-full sm:w-72">
              <SelectValue placeholder="Choose a field">
                {chosenLabel ? candidateLabel(chosenLabel) : null}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {labelCandidates.map((attribute) => (
                <SelectItem key={attribute.id} value={attribute.id}>
                  {candidateLabel(attribute)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            The field that names a record on its page, in links and in pickers.
          </FieldDescription>
        </Field>
      </FieldGroup>
      <div className="flex justify-end">
        <Button
          type="submit"
          size="sm"
          disabled={!dirty || taken !== undefined}
          loading={update.isPending}
        >
          Save changes
        </Button>
      </div>
    </form>
  );
};

const FieldsTable = ({
  attributes,
  mayDelete,
  object,
}: {
  attributes: Attribute[];
  /** The viewer may delete fields (`attributes.delete`). */
  mayDelete: boolean;
  object: CrmObject;
}) => {
  const catalog = usePluginCatalog();
  const deleteAttribute = useDeleteAttribute();
  const [editing, setEditing] = useState<{ attribute: Attribute | null } | null>(null);
  const ordered = attributes.toSorted((a, b) => a.position - b.position);

  const reorder = useMutation(
    orpc.attributes.reorder.mutationOptions({
      meta: { errorToast: false },
      // A move names every field the page shows: refused (`attributesChangedData`) when a field
      // was added or deleted elsewhere since; its effects re-read them, so the next move works.
      onError: (error) => {
        showError(
          error instanceof ORPCError && attributesChangedData.safeParse(error.data).success
            ? "The fields changed in the meantime. Try again."
            : error,
        );
      },
      // The arrows wait for the order the move (or its refusal) left: the next move starts from
      // it. Any other failure changed nothing.
      onSettled: (_answer, error, _input, _onMutateResult, { client }) =>
        error === null || isRefusal(error)
          ? readsRefreshed(client, [orpc.objects.get.key()])
          : undefined,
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
    reorder.mutate({ attributes: ids, object: object.id });
  };
  const updateAttribute = useMutation(orpc.attributes.update.mutationOptions());
  const setHidden = (attribute: Attribute, isHidden: boolean) =>
    updateAttribute.mutate({ attribute: attribute.id, isHidden, object: object.id });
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
            {object.origin === "managed"
              ? "Each field is a column of this object's table."
              : "Columns of the connected table, plus fields stored in dataembed."}
          </p>
        </div>
        {object.primaryKey === null ? null : (
          <Button size="sm" variant="outline" onClick={() => setEditing({ attribute: null })}>
            <PlusIcon />
            Add field
          </Button>
        )}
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
              const pluginInfo = catalog.fieldTypeInfo(attribute.type);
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
                      {attribute.isSystem ? <Flag>System</Flag> : null}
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
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      <AppIcon name={typeIconOf(attribute.type, pluginInfo)} className="size-3.5" />
                      {typeLabelOf(attribute.type, pluginInfo)}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-xs text-muted-foreground">
                    {attribute.storage === "column" ? (
                      <span className="font-mono">
                        {attribute.columnName}
                        {attribute.sourceType
                          ? ` · ${attribute.sourceType}${attribute.isArray ? "[]" : ""}`
                          : ""}
                      </span>
                    ) : (
                      "dataembed"
                    )}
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
                              onClick={() => setEditing({ attribute })}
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
                      {!mayDelete || attribute.isSystem || attribute.isPrimaryKey ? null : (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Delete ${attribute.label}`}
                                onClick={() => deleteAttribute(attribute, object)}
                              />
                            }
                          >
                            <Trash2Icon />
                          </TooltipTrigger>
                          <TooltipContent>Delete</TooltipContent>
                        </Tooltip>
                      )}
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
        attribute={editing?.attribute ?? null}
        attributes={attributes}
        object={object}
      />
    </section>
  );
};

const DangerZone = ({
  object,
  onDeleted,
  slug,
}: {
  object: CrmObject;
  onDeleted: () => void;
  /** The slug this page reads the object by: the input of its `objects.get` query. */
  slug: string;
}) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  // Its effects retire the object's schema read: it would only answer NOT_FOUND now, and this
  // page still shows it until the list opens (it is marked stale, not refetched).
  const remove = useMutation(
    orpc.objects.delete.mutationOptions({
      onSuccess: () => {
        onDeleted();
        toast.success(`${object.labelPlural} deleted`);
        // Replace: the deleted object's settings leave the history, so Back can't return to them.
        router.replace(settingsHref(workspace, "objects"));
      },
    }),
  );
  const managed = object.origin === "managed";
  const confirm = () =>
    alertDialog.open(`Delete ${object.labelPlural}?`, {
      action: {
        label: "Delete object",
        // Named by the slug the page reads it by, so its read is the one retired.
        onClick: async () => {
          await remove.mutateAsync({ object: slug });
        },
        variant: "destructive",
      },
      description: managed
        ? "Its table and every record in it are dropped. This can't be undone."
        : "dataembed stops showing this table and forgets its views and stored values. The table in your database isn't touched.",
    });
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 p-4">
      <div>
        <h3 className="text-sm font-semibold">Delete this object</h3>
        <p className="text-xs text-muted-foreground">
          {managed
            ? "Drops its table with all records."
            : "Removes it from dataembed only; your database stays as it is."}
        </p>
      </div>
      <Button variant="destructive" size="sm" onClick={confirm} loading={remove.isPending}>
        <Trash2Icon />
        Delete object
      </Button>
    </section>
  );
};

/**
 * One object's settings: names and icon, the record-name field, its fields, and deletion. The page
 * prefetches the object; its Suspense fallback is the skeleton. Deleting the object or a field and
 * choosing a record key are offered to those who may do it (owners and admins).
 */
export const ObjectSettings = ({ slug }: { slug: string }) => {
  const workspace = useWorkspaceSlug();
  const schema = useSuspenseQuery(orpc.objects.get.queryOptions({ input: { object: slug } }));
  const mayDeleteObject = useMayCall(["objects", "delete"]);
  const mayDeleteFields = useMayCall(["attributes", "delete"]);
  const maySetKey = useIsWorkspaceAdmin();
  // The id, not a flag: an object made again under the same slug is a different one.
  const [deletedId, setDeletedId] = useState<string | null>(null);
  const { attributes, object } = schema.data;
  if (deletedId === object.id) {
    // Shown until the list opens, and if this page is ever shown again (Next keeps page state).
    return (
      <ErrorState
        title={`${object.labelPlural} deleted`}
        message={`${object.labelPlural} and its fields were deleted.`}
        back={{ href: settingsHref(workspace, "objects"), label: "All objects" }}
        withHeader={false}
      />
    );
  }
  return (
    <SettingsSection
      title={
        <span className="flex items-center gap-2">
          <SettingsBackLink href={settingsHref(workspace, "objects")} label="All objects" />
          <AppIcon name={object.icon} className="size-4" />
          {object.labelPlural}
        </span>
      }
      description={
        object.origin === "managed"
          ? "Created in your workspace database."
          : `Imported from ${object.sourceSchema}.${object.sourceTable}.`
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
      {maySetKey && object.origin === "introspected" && object.primaryKey === null ? (
        <RecordKeyForm object={object} attributes={attributes} />
      ) : null}
      <GeneralForm key={JSON.stringify(object)} object={object} attributes={attributes} />
      <FieldsTable mayDelete={mayDeleteFields} object={object} attributes={attributes} />
      {mayDeleteObject ? (
        <DangerZone object={object} slug={slug} onDeleted={() => setDeletedId(object.id)} />
      ) : (
        <AdminOnlyNote>Only workspace admins can delete this object or its fields.</AdminOnlyNote>
      )}
    </SettingsSection>
  );
};
