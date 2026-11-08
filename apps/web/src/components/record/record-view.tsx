"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { parseContributionId } from "@repo/contract/plugin/type-id";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import type { RecordSlotContext } from "@repo/plugin-sdk/contributions/panels";
import { useUndo } from "@/components/activity/use-undo";
import { ErrorState } from "@/components/app/error-state";
import { routeErrorKind } from "@/components/app/route-error-kind";
import { PageHeader } from "@/components/app/page-header";
import { useSetPageContext } from "@/components/app/page-context";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { formatFieldValue } from "@/components/fields/format-field-value";
import { CustomizeButton } from "@/components/layout/customize-button";
import { CustomizedChip } from "@/components/layout/customized-chip";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
} from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot, shownSectionIds } from "@/components/layout/slot";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";
import { pluginsNeedingSetup } from "@/components/plugins/plugins-needing-setup";
import { useReferenceLabels } from "@/components/records/records-context";
import type { OptimisticWrite } from "@/components/records/optimistic-writes";
import { applyWrite, revertWrite } from "@/components/records/optimistic-writes";
import { usePluginRunner } from "@/components/records/use-plugin-runner";
import { orpc } from "@/orpc/client";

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

const NO_LABELS: ReferenceLabels = {};

/** The record's title and its object, above the aside's sections. */
const RecordTitleCard = ({ object, title }: { object: CrmObject; title: string }) => (
  <div className="mb-4 flex items-center gap-3">
    <span className="flex size-10 items-center justify-center rounded-lg border bg-muted/40">
      <Icon name={object.icon} className="size-5 text-muted-foreground" />
    </span>
    <div className="min-w-0">
      <h2 className="truncate text-lg font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{object.labelSingular}</p>
    </div>
  </div>
);

interface RecordPageProps {
  attributes: Attribute[];
  object: CrmObject;
  recordId: string;
  /** The object as the URL names it: the record layout is read (and retired) by it. */
  slug: string;
}

const RecordPage = ({ attributes, object, recordId, slug }: RecordPageProps) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  // Set once the record is deleted: its reads stop (they'd 404) while the page navigates away.
  const [deleted, setDeleted] = useState(false);
  const recordOptions = orpc.records.get.queryOptions({
    enabled: !deleted,
    input: { object: object.id, recordId, workspace },
  });
  const record = useQuery(recordOptions);
  const references = useReferenceLabels(record.data?.referenceLabels ?? NO_LABELS);
  const runner = usePluginRunner(object);
  const editor = useLayoutEditor(
    { object: slug, surface: "record" },
    panelOptionsParser(attributes),
  );
  useSetPageContext({
    objectId: object.id,
    objectSlug: object.slug,
    page: "record",
    recordId,
    sections: shownSectionIds(editor.layout),
  });

  const offerUndo = useUndo();
  const updateKey = orpc.records.update.mutationKey();
  /** Saves still running, this one included (a mutation counts until its callbacks finish). */
  const savesInFlight = () => queryClient.isMutating({ mutationKey: updateKey });
  const update = useMutation(
    orpc.records.update.mutationOptions<OptimisticWrite>({
      // Undo only this save's fields, and only where they still show its value: another save
      // may have written other fields (or this one) since, and restoring the whole snapshot
      // taken when this save started would wipe those edits.
      // A failed save reads the record again as stored (its `invalidates`).
      onError: (_error, _variables, write) => {
        if (write) {
          queryClient.setQueryData(recordOptions.queryKey, (current) =>
            current
              ? {
                  ...current,
                  record: { ...current.record, values: revertWrite(current.record.values, write) },
                }
              : current,
          );
        }
      },
      // Show the edit at once, so the next edit (another field, or the same one) builds on it.
      onMutate: async (variables) => {
        await queryClient.cancelQueries({ queryKey: recordOptions.queryKey });
        const before = queryClient.getQueryData(recordOptions.queryKey)?.record.values;
        const parsed = recordValuesInput.safeParse(variables.values);
        const written = parsed.success ? parsed.data : {};
        queryClient.setQueryData(recordOptions.queryKey, (current) =>
          current
            ? {
                ...current,
                record: { ...current.record, values: applyWrite(current.record.values, written) },
              }
            : current,
        );
        return { before, written };
      },
      // Only the last save to settle shows its answer (one settling while another runs would put
      // back the other's old value); the record is read again once the last one has answered.
      onSuccess: ({ activityIds, record: saved }) => {
        offerUndo(`${object.labelSingular} updated`, activityIds);
        if (savesInFlight() > 1) {
          return;
        }
        queryClient.setQueryData(recordOptions.queryKey, (previous) =>
          previous ? { ...previous, record: saved } : previous,
        );
      },
    }),
  );
  // The record's own reads go before the delete invalidates the rest (the lists and other
  // records' related lists that may still show it): read again on the way out, they would 404.
  // Its query is disabled from the next render, and the panels reading the others are gone.
  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onSuccess: () => {
        // The confirm dialog awaits the delete, which stays pending until its reads land: the
        // page it confirmed on is gone now.
        alertDialog.close();
        setDeleted(true);
        queryClient.removeQueries({
          queryKey: orpc.records.key({ input: { object: object.id, recordId } }),
        });
        toast.success(`${object.labelSingular} deleted`);
        // Replace: the deleted record's page leaves the history, so Back can't return to it.
        router.replace(objectHref(workspace, object.slug));
      },
    }),
  );

  const save = (attribute: Attribute, value: JsonValue, label?: string) => {
    if (label !== undefined && attribute.config.reference) {
      references.remember(attribute.config.reference.targetObjectId, String(value), label);
    }
    update.mutate({ object: object.id, recordId, values: { [attribute.id]: value }, workspace });
  };

  const confirmDelete = () =>
    alertDialog.open(`Delete this ${object.labelSingular.toLowerCase()}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await remove.mutateAsync({ object: object.id, recordIds: [recordId], workspace });
        },
        variant: "destructive",
      },
      description: "This can't be undone.",
    });

  if (deleted) {
    // Shown until the list opens, and if this page is ever shown again (Next keeps page state).
    return (
      <ErrorState
        title={`${object.labelSingular} deleted`}
        message={`This ${object.labelSingular.toLowerCase()} was deleted.`}
        back={{
          href: objectHref(workspace, object.slug),
          label: `All ${object.labelPlural.toLowerCase()}`,
        }}
        withHeader
      />
    );
  }
  // A refetch that failed for a while (after a save, on refocus) keeps the record loaded before it
  // on screen. A first load that failed, or an answer that the record is gone or out of reach,
  // shows the error instead.
  const failure = record.error === null ? null : routeErrorKind(record.error);
  if (record.data === undefined || failure === "missing" || failure === "forbidden") {
    return record.isError ? (
      <>
        <PageHeader
          breadcrumbs={[{ href: objectHref(workspace, object.slug), label: object.labelPlural }]}
          title="Not found"
        />
        <p className="p-8 text-sm text-muted-foreground">{record.error.message}</p>
      </>
    ) : (
      <RecordViewSkeleton />
    );
  }

  const { record: row } = record.data;
  const title = recordTitle(object, attributes, row.values, formatFieldValue);
  const context: RecordSlotContext = {
    attributes,
    object,
    record: row,
    recordId,
    referenceLabels: references.labels,
    save,
  };

  return (
    <LayoutEditorProvider editor={editor}>
      <PageHeader
        breadcrumbs={[
          {
            href: objectHref(workspace, object.slug),
            label: (
              <span className="flex items-center gap-1.5">
                <Icon name={object.icon} className="size-3.5" />
                {object.labelPlural}
              </span>
            ),
          },
        ]}
        title={title}
        actions={
          <>
            <PluginSetupNotice
              plugins={pluginsNeedingSetup(runner.plugins, attributes, object).filter((plugin) =>
                attributes.some(
                  (attribute) => parseContributionId(attribute.type).pluginId === plugin.id,
                ),
              )}
            />
            {object.canDelete ? (
              <Button variant="ghost" size="sm" onClick={confirmDelete} loading={remove.isPending}>
                <Trash2Icon />
                <span className="hidden sm:inline">Delete</span>
              </Button>
            ) : null}
            <CustomizedChip />
            <CustomizeButton />
          </>
        }
      />
      <LayoutEditorToolbar />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="shrink-0 border-b p-4 lg:w-[400px] lg:overflow-y-auto lg:border-r lg:border-b-0">
          <RecordTitleCard object={object} title={title} />
          <Slot slot="record.aside" context={context} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col p-4 md:p-6 lg:overflow-y-auto">
          <Slot slot="record.tabs" context={context} />
        </div>
      </div>
      {runner.dialog}
    </LayoutEditorProvider>
  );
};

/**
 * A record's page: its title, then the sections its layout places (by default its fields and
 * related records in the aside, its activity as the one tab), customizable in edit mode.
 */
export const RecordView = ({ recordId, slug }: { recordId: string; slug: string }) => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );
  return (
    <RecordPage object={data.object} attributes={data.attributes} recordId={recordId} slug={slug} />
  );
};
