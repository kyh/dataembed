"use client";

import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { parseContributionId } from "@repo/contract/plugin/type-id";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import type { RecordSlotContext } from "@repo/plugin-sdk/contributions/panels";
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
import { usePluginRunner } from "@/components/records/use-plugin-runner";
import { orpc } from "@/orpc/client";

import { RecordTitleCard } from "./record-title-card";
import { useRecordEditor } from "./use-record-editor";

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
  const { confirmDelete, deleted, deleting, record, referenceLabels, save } = useRecordEditor({
    object,
    // Replace: the deleted record's page leaves the history, so Back can't return to it.
    onDeleted: () => router.replace(objectHref(workspace, object.slug)),
    recordId,
  });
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
    referenceLabels,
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
              <Button variant="ghost" size="sm" onClick={confirmDelete} loading={deleting}>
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
