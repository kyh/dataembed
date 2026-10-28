"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { AppIcon } from "@/components/app/app-icon";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { useSetPageContext } from "@/components/app/page-context";
import { useActionRunner } from "@/components/plugins/action-runner";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";
import { pluginsNeedingSetup } from "@/components/plugins/plugins-needing-setup";
import { useObjectActions, usePluginCatalog } from "@/components/plugins/use-plugins";
import { isReadBack } from "@/components/records/written-records";
import { isVisibleAttribute, typeIconOf } from "@/lib/attribute-types";
import { formatAttributeValue } from "@/lib/format-value";
import { isOutcomeUnknown, showWriteError, showWriteWarning } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { ActivityTimeline } from "./activity-timeline";
import { FieldValueEditor } from "./field-value-editor";
import { RelatedRecords } from "./related-records";
import { revertFields } from "./revert-fields";

export const RecordViewSkeleton = () => (
  <>
    <PageHeader title={<Skeleton className="h-4 w-40" />} />
    <div className="flex flex-col gap-3 p-6">
      <Skeleton className="h-6 w-64" />
      <Skeleton className="h-8 w-full max-w-md" />
      <Skeleton className="h-8 w-full max-w-md" />
      <Skeleton className="h-8 w-full max-w-md" />
    </div>
  </>
);

const titleOf = (
  object: CrmObject,
  attributes: Attribute[],
  values: Record<string, JsonValue>,
): string => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const text = label ? formatAttributeValue(label, values[label.id]) : "";
  return text === "" ? `Untitled ${object.labelSingular.toLowerCase()}` : text;
};

/** Plugin cell actions for this record (e.g. "compute this AI field"), keyed by attribute. */
const useCellRunner = (object: CrmObject, recordId: string) => {
  const { fieldTypeInfo, plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const runner = useActionRunner(object);
  const { run } = runner;
  const runFor = useCallback(
    (attribute: Attribute) => {
      const cellAction = fieldTypeInfo(attribute.type)?.cellAction;
      const [pluginId] = attribute.type.split("/");
      const action = actions.find(
        (candidate) => candidate.id === cellAction && candidate.pluginId === pluginId,
      );
      return action
        ? () => run(action, { attributeId: attribute.id, object: object.id, recordIds: [recordId] })
        : null;
    },
    [actions, fieldTypeInfo, object.id, recordId, run],
  );
  return { dialog: runner.dialog, plugins, runFor };
};

/** What a save changed in `records.get`, to undo if it fails. */
interface UpdateSnapshot {
  /** What `records.get` held when the save started. */
  previous: { record: RecordRow; referenceLabels: ReferenceLabels } | undefined;
  /** The values the save wrote into it (shown at once, before the server answers). */
  written: Record<string, JsonValue>;
}

interface RecordPageProps {
  attributes: Attribute[];
  object: CrmObject;
  recordId: string;
}

const RecordPage = ({ attributes, object, recordId }: RecordPageProps) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Set once the record is deleted: its reads stop (they'd 404) while the page navigates away.
  const [deleted, setDeleted] = useState(false);
  const recordInput = { object: object.id, recordId };
  const recordOptions = orpc.records.get.queryOptions({
    enabled: !deleted,
    input: recordInput,
  });
  const record = useQuery(recordOptions);
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} }));
  const [picked, setPicked] = useState<ReferenceLabels>({});
  const cells = useCellRunner(object, recordId);
  useSetPageContext({ objectId: object.id, objectSlug: object.slug, recordId });

  const objectsById = useMemo(
    () => new Map(objects.data.objects.map((candidate) => [candidate.id, candidate])),
    [objects.data],
  );
  const referenceLabels = useMemo(() => {
    const merged: ReferenceLabels = { ...record.data?.referenceLabels };
    for (const [targetId, labels] of Object.entries(picked)) {
      merged[targetId] = { ...merged[targetId], ...labels };
    }
    return merged;
  }, [picked, record.data]);

  const updateKey = orpc.records.update.mutationKey();
  /** Saves still running, this one included (a mutation counts until its callbacks finish). */
  const savesInFlight = () => queryClient.isMutating({ mutationKey: updateKey });
  const update = useMutation(
    orpc.records.update.mutationOptions<UpdateSnapshot>({
      // Undo only this save's fields, and only where they still show its value: another save
      // may have written other fields (or this one) since, and restoring the whole snapshot
      // taken when this save started would wipe those edits.
      onError: (error, _variables, context) => {
        if (context) {
          queryClient.setQueryData(recordOptions.queryKey, (current) =>
            current
              ? {
                  ...current,
                  record: {
                    ...current.record,
                    values: revertFields(
                      current.record.values,
                      context.previous?.record.values,
                      context.written,
                    ),
                  },
                }
              : current,
          );
        }
        // An outcome we couldn't confirm: `onSettled` refetches the record as stored.
        showWriteError(error);
      },
      // Show the edit at once, so the next edit (another field, or the same one) builds on it.
      onMutate: async (variables) => {
        await queryClient.cancelQueries({ queryKey: recordOptions.queryKey });
        const previous = queryClient.getQueryData(recordOptions.queryKey);
        const parsed = recordValuesInput.safeParse(variables.values);
        const written = parsed.success ? parsed.data : {};
        queryClient.setQueryData(recordOptions.queryKey, (current) =>
          current
            ? {
                ...current,
                record: { ...current.record, values: { ...current.record.values, ...written } },
              }
            : current,
        );
        return { previous, written };
      },
      // Only the last save to settle refreshes (one settling while another runs would put back
      // the other's old value). Not awaited: a save waiting on its refetches would still count
      // as running, and the next one to settle would skip its refresh.
      onSettled: () => {
        if (savesInFlight() > 1) {
          return;
        }
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.records.events.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
        ]);
      },
      onSuccess: ({ record: saved, warning }) => {
        showWriteWarning(warning);
        // A record returned with its id only (not read back) would blank every field: the edit
        // stays as shown, and `onSettled`'s refetch brings the stored values.
        if (savesInFlight() > 1 || !isReadBack(saved)) {
          return;
        }
        queryClient.setQueryData(recordOptions.queryKey, (previous) =>
          previous ? { ...previous, record: saved } : previous,
        );
      },
    }),
  );
  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onError: async (failure) => {
        showWriteError(failure);
        if (isOutcomeUnknown(failure)) {
          // It may have been deleted after all: show the record (or its absence) as stored.
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
            queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
          ]);
        }
      },
      onSuccess: async ({ warning }) => {
        setDeleted(true);
        // Drop this record's reads before leaving, so nothing refetches (and 404s) on the way out.
        const own = [
          orpc.records.get.key({ input: recordInput }),
          orpc.records.related.key({ input: recordInput }),
          orpc.records.events.key({ input: recordInput }),
        ];
        await Promise.all(own.map((queryKey) => queryClient.cancelQueries({ queryKey })));
        for (const queryKey of own) {
          queryClient.removeQueries({ queryKey });
        }
        toast.success(`${object.labelSingular} deleted`);
        showWriteWarning(warning);
        // Replace: the deleted record's page leaves the history, so Back can't return to it.
        router.replace(`/objects/${object.slug}`);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.records.list.key() }),
          // Other records' related lists may still show this one.
          queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
        ]);
      },
    }),
  );

  const save = (attribute: Attribute, value: JsonValue, label?: string) => {
    if (label !== undefined && attribute.config.reference) {
      const { targetObjectId } = attribute.config.reference;
      setPicked((previous) => ({
        ...previous,
        [targetObjectId]: { ...previous[targetObjectId], [String(value)]: label },
      }));
    }
    update.mutate({ object: object.id, recordId, values: { [attribute.id]: value } });
  };

  const confirmDelete = () =>
    alertDialog.open(`Delete this ${object.labelSingular.toLowerCase()}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ object: object.id, recordIds: [recordId] });
        },
      },
      cancel: { label: "Cancel" },
      description: "This can't be undone.",
    });

  if (deleted) {
    // Shown until the list opens, and if this page is ever shown again (Next keeps page state).
    return (
      <ErrorState
        title={`${object.labelSingular} deleted`}
        message={`This ${object.labelSingular.toLowerCase()} was deleted.`}
        back={{ href: `/objects/${object.slug}`, label: `All ${object.labelPlural.toLowerCase()}` }}
        withHeader
      />
    );
  }
  if (record.isPending) {
    return <RecordViewSkeleton />;
  }
  if (record.isError) {
    return (
      <>
        <PageHeader
          breadcrumbs={[{ href: `/objects/${object.slug}`, label: object.labelPlural }]}
          title="Not found"
        />
        <p className="p-8 text-sm text-muted-foreground">{record.error.message}</p>
      </>
    );
  }

  const { record: row } = record.data;
  const visible = attributes.filter(isVisibleAttribute);
  const title = titleOf(object, attributes, row.values);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            href: `/objects/${object.slug}`,
            label: (
              <span className="flex items-center gap-1.5">
                <AppIcon name={object.icon} className="size-3.5" />
                {object.labelPlural}
              </span>
            ),
          },
        ]}
        title={title}
        actions={
          <>
            <PluginSetupNotice
              plugins={pluginsNeedingSetup(cells.plugins, attributes, object).filter((plugin) =>
                attributes.some((attribute) => attribute.type.startsWith(`${plugin.id}/`)),
              )}
            />
            {object.canDelete ? (
              <Button variant="ghost" size="sm" onClick={confirmDelete} loading={remove.isPending}>
                <Trash2Icon />
                <span className="hidden sm:inline">Delete</span>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="shrink-0 border-b p-4 lg:w-[400px] lg:overflow-y-auto lg:border-r lg:border-b-0">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-lg border bg-muted/40">
              <AppIcon name={object.icon} className="size-5 text-muted-foreground" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">{title}</h2>
              <p className="text-xs text-muted-foreground">{object.labelSingular}</p>
            </div>
          </div>
          <dl className="flex flex-col gap-0.5">
            {visible.map((attribute) => (
              <div key={attribute.id} className="grid grid-cols-[8.5rem_1fr] items-start gap-2">
                <dt
                  className="flex h-8 items-center gap-1.5 truncate text-xs text-muted-foreground"
                  title={attribute.description ?? attribute.label}
                >
                  <AppIcon name={typeIconOf(attribute.type)} className="size-3.5 shrink-0" />
                  <span className="truncate">{attribute.label}</span>
                </dt>
                <dd className="min-w-0">
                  <FieldValueEditor
                    attribute={attribute}
                    object={object}
                    objectsById={objectsById}
                    recordId={recordId}
                    value={row.values[attribute.id]}
                    meta={row.cells[attribute.id] ?? null}
                    referenceLabels={referenceLabels}
                    onRun={cells.runFor(attribute)}
                    onCommit={(value, label) => save(attribute, value, label)}
                  />
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 px-1 text-xs text-muted-foreground">
            <Link href={`/settings/objects/${object.slug}`} className="hover:underline">
              Manage fields
            </Link>
          </p>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-8 p-4 md:p-6 lg:overflow-y-auto">
          <RelatedRecords object={object} recordId={recordId} />
          <ActivityTimeline object={object} attributes={attributes} recordId={recordId} />
        </div>
      </div>
      {cells.dialog}
    </>
  );
};

/** A record's page: its fields (editable in place), related records and activity. */
export const RecordView = ({ recordId, slug }: { recordId: string; slug: string }) => {
  const { data } = useSuspenseQuery(orpc.objects.get.queryOptions({ input: { object: slug } }));
  return <RecordPage object={data.object} attributes={data.attributes} recordId={recordId} />;
};
