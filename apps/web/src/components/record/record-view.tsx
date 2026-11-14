"use client";

import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { NO_PAGE } from "@repo/plugin-sdk/app";
import type { RecordSlotContext } from "@repo/plugin-sdk/contributions/panels";
import { ErrorState } from "@/components/app/error-state";
import { PageHeader } from "@/components/app/page-header";
import { useSetPageContext } from "@/components/app/page-context";
import { PageFailure } from "@/components/app/route-error";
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
import { orpc } from "@/orpc/client";

import { RecordPeekBar } from "./record-peek";
import { RecordTitleCard } from "./record-title-card";
import { useRecordEditor } from "./use-record-editor";

/** Where a record shows: its own page, or the peek, a sheet over the page it was opened from. */
export type RecordFrame = "page" | "peek";

export const RecordViewSkeleton = ({ frame }: { frame: RecordFrame }) => (
  <>
    {frame === "page" ? <PageHeader title={<Skeleton className="h-4 w-40" />} /> : null}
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
  frame: RecordFrame;
  object: CrmObject;
  recordId: string;
  /** The object as the URL names it: the record layout is read (and retired) by it. */
  slug: string;
}

const RecordPage = ({ attributes, frame, object, recordId, slug }: RecordPageProps) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const { confirmDelete, deleted, deleting, record, referenceLabels, save } = useRecordEditor({
    object,
    // The page replaces itself, so Back can't return to the deleted record; the peek goes Back to
    // the page under it.
    onDeleted: () =>
      frame === "page" ? router.replace(objectHref(workspace, object.slug)) : router.back(),
    recordId,
  });
  const editor = useLayoutEditor(
    { object: slug, surface: "record" },
    panelOptionsParser(attributes),
  );
  // The page's own branches: a deleted or unreadable record isn't "this" one to the copilot, but a
  // loading one is, since the URL names it.
  const gone = deleted || record.kind === "failed" || record.kind === "unavailable";
  useSetPageContext(
    gone
      ? NO_PAGE
      : {
          objectSlug: object.slug,
          page: "record",
          recordId,
          sections: shownSectionIds(editor.layout),
        },
  );

  const allRecords = {
    href: objectHref(workspace, object.slug),
    label: `All ${object.labelPlural.toLowerCase()}`,
  };
  const withHeader = frame === "page";
  if (deleted) {
    // Shown until the list opens, and if this page is ever shown again (Next keeps page state).
    return (
      <ErrorState
        title={`${object.labelSingular} deleted`}
        message={`This ${object.labelSingular.toLowerCase()} was deleted.`}
        back={allRecords}
        withHeader={withHeader}
      />
    );
  }
  if (record.kind === "loading") {
    return <RecordViewSkeleton frame={frame} />;
  }
  if (record.kind !== "ready") {
    return <PageFailure read={record} back={allRecords} withHeader={withHeader} />;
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
  const crumb = {
    href: objectHref(workspace, object.slug),
    label: (
      <span className="flex items-center gap-1.5">
        <Icon name={object.icon} className="size-3.5" />
        {object.labelPlural}
      </span>
    ),
  };
  const deleteButton = object.writeAccess.delete.allowed ? (
    <Button variant="ghost" size="sm" onClick={confirmDelete} loading={deleting}>
      <Trash2Icon />
      <span className="hidden sm:inline">Delete</span>
    </Button>
  ) : null;

  return (
    <LayoutEditorProvider editor={editor}>
      {frame === "page" ? (
        <>
          <PageHeader
            breadcrumbs={[crumb]}
            title={title}
            actions={
              <>
                {deleteButton}
                <CustomizedChip />
                <CustomizeButton />
              </>
            }
          />
          <LayoutEditorToolbar />
        </>
      ) : (
        <RecordPeekBar
          actions={deleteButton}
          crumb={crumb}
          href={recordHref(workspace, slug, recordId)}
          title={title}
        />
      )}
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
          <aside className="shrink-0 border-b p-4 @3xl:w-[400px] @3xl:overflow-y-auto @3xl:border-r @3xl:border-b-0">
            <RecordTitleCard object={object} title={title} />
            <Slot slot="record.aside" context={context} />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col p-4 md:p-6 @3xl:overflow-y-auto">
            <Slot slot="record.tabs" context={context} />
          </div>
        </div>
      </div>
    </LayoutEditorProvider>
  );
};

/** One record UI for its page and the peek, whose bar stands for the page's header. */
export const RecordView = ({
  frame,
  recordId,
  slug,
}: {
  frame: RecordFrame;
  recordId: string;
  slug: string;
}) => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );
  return (
    <RecordPage
      attributes={data.attributes}
      frame={frame}
      object={data.object}
      recordId={recordId}
      slug={slug}
    />
  );
};
