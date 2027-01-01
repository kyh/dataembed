"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { NO_PAGE } from "@repo/plugin-sdk/app";
import type { RecordPlaceContext } from "@repo/plugin-sdk/contributions/panels";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";

import { ErrorState } from "#/components/app/error-state.tsx";
import { useSetPageContext } from "#/components/app/page-context.tsx";
import { PageHeader } from "#/components/app/page-header.tsx";
import { PageFailure } from "#/components/app/route-error.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { formatFieldValue } from "#/components/fields/format-field-value.ts";
import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
} from "#/components/layout/layout-editor.tsx";
import { LayoutPlace, shownSectionIds, shownSections } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { orpc } from "#/orpc/client.ts";

import { RecordSheetHeader } from "./record-sheet.tsx";
import { RecordTitleCard } from "./record-title-card.tsx";
import { useRecordEditor } from "./use-record-editor.ts";

/** Where a record shows: its own page, or a sheet over the page it was opened from. */
export type RecordVariant = "page" | "sheet";

export const RecordBodySkeleton = ({ variant }: { variant: RecordVariant }) => (
  <>
    {variant === "page" ? <PageHeader title={<Skeleton className="h-4 w-40" />} /> : null}
    <div className="flex flex-col gap-3 p-6">
      <Skeleton className="h-6 w-64" />
      <Skeleton className="h-8 w-full max-w-md" />
      <Skeleton className="h-8 w-full max-w-md" />
      <Skeleton className="h-8 w-full max-w-md" />
    </div>
  </>
);

interface RecordContentProps {
  fields: Field[];
  object: DataObject;
  recordId: string;
  slug: string;
  variant: RecordVariant;
}

const RecordContent = ({ fields, object, recordId, slug, variant }: RecordContentProps) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();

  const { confirmDelete, deleted, deleting, record, referenceLabels, save } = useRecordEditor({
    object,
    onDeleted: () => {
      if (variant === "page") {
        router.replace(objectHref(workspace, object.slug));
      } else {
        router.back();
      }
    },
    recordId,
  });

  const editor = useLayoutEditor({ object: slug, surface: "record" }, panelOptionsParser(fields));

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

  const withHeader = variant === "page";

  if (deleted) {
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
    return <RecordBodySkeleton variant={variant} />;
  }

  if (record.kind !== "ready") {
    return <PageFailure read={record} back={allRecords} withHeader={withHeader} />;
  }

  const { record: row } = record.data;
  const title = recordTitle(object, fields, row.values, formatFieldValue);

  const context: RecordPlaceContext = {
    fields,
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
      <Trash2Icon data-icon="inline-start" />
      <span className="max-sm:sr-only">Delete</span>
    </Button>
  ) : null;

  const hasTabs =
    editor.mode.kind === "editing" || shownSections(editor.layout, "record.tabs").length > 0;

  return (
    <LayoutEditorProvider editor={editor}>
      {variant === "page" ? (
        <>
          <PageHeader
            breadcrumbs={[crumb]}
            title={title}
            tab={{ icon: object.icon, title }}
            actions={
              <>
                {deleteButton}
                <LayoutJustMeChip />
                <CustomizeButton />
              </>
            }
          />
          <LayoutEditorToolbar />
        </>
      ) : (
        <RecordSheetHeader
          actions={deleteButton}
          crumb={crumb}
          href={recordHref(workspace, slug, recordId)}
          title={title}
        />
      )}
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            "grid min-h-0 flex-1 content-start grid-cols-1 overflow-y-auto [grid-template-areas:'title'_'side'_'main']",
            hasTabs &&
              "@[900px]:grid-cols-[minmax(0,1fr)_372px] @[900px]:grid-rows-[auto_minmax(0,1fr)] @[900px]:overflow-hidden @[900px]:[grid-template-areas:'title_side'_'main_side']",
          )}
        >
          <div className="min-w-0 px-5 pt-5 [grid-area:title]">
            <RecordTitleCard object={object} title={title} />
          </div>
          <aside
            className={cn(
              "mt-5 min-w-0 px-5 py-3 [grid-area:side]",
              hasTabs
                ? "border-y @[900px]:mt-0 @[900px]:overflow-y-auto @[900px]:border-y-0 @[900px]:border-l @[900px]:px-5 @[900px]:py-4"
                : "border-t pb-10 *:max-w-3xl",
            )}
          >
            <LayoutPlace place="record.side" context={context} />
          </aside>
          {hasTabs ? (
            <div className="flex min-w-0 flex-col px-5 pt-4 pb-10 [grid-area:main] @[900px]:overflow-y-auto">
              <LayoutPlace place="record.tabs" context={context} />
            </div>
          ) : null}
        </div>
      </div>
    </LayoutEditorProvider>
  );
};

/** One record UI for its page and its sheet, whose header stands for the page's. */
export const RecordBody = ({
  recordId,
  slug,
  variant,
}: {
  recordId: string;
  slug: string;
  variant: RecordVariant;
}) => {
  const workspace = useWorkspaceSlug();

  const { data } = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  return (
    <RecordContent
      fields={data.fields}
      object={data.object}
      recordId={recordId}
      slug={slug}
      variant={variant}
    />
  );
};
