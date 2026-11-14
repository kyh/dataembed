"use client";

import type { ReactNode } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { pluralize } from "@repo/contract/text";
import { useMayCall } from "@repo/plugin-sdk/app";
import { PageHeader } from "@/components/app/page-header";
import { useSetPageContext } from "@/components/app/page-context";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { CustomizeButton } from "@/components/layout/customize-button";
import { CustomizedChip } from "@/components/layout/customized-chip";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
} from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot, shownSectionIds } from "@/components/layout/slot";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { orpc } from "@/orpc/client";

const HOME: LayoutTarget = { surface: "home" };

/** The home page names no object: its sections' options take no fields. */
const parseOptions = panelOptionsParser([]);

/** A titled section of the default home: Objects, Get started, Recent activity. */
const SectionSkeleton = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <Skeleton className="h-5 w-24" />
    {children}
  </div>
);

const FEED_ROWS = [1, 2, 3, 4, 5];

export const HomeViewSkeleton = () => (
  <>
    <PageHeader title="Home" />
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="flex flex-col gap-6">
        <SectionSkeleton>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        </SectionSkeleton>
        <SectionSkeleton>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        </SectionSkeleton>
        <SectionSkeleton>
          <div className="divide-y rounded-lg border">
            {FEED_ROWS.map((row) => (
              <div key={row} className="px-3 py-2">
                <Skeleton className="h-6" />
              </div>
            ))}
          </div>
        </SectionSkeleton>
      </div>
    </div>
  </>
);

export const HomeView = () => {
  const slug = useWorkspaceSlug();
  const summary = useSuspenseQuery(orpc.workspace.get.queryOptions({ input: { workspace: slug } }));
  const editor = useLayoutEditor(HOME, parseOptions);
  useSetPageContext({ page: "home", sections: shownSectionIds(editor.layout) });
  const { dataSourceCount, objectCount, workspace } = summary.data;
  // Those who may connect one are sent to Settings → Data sources instead (the page's gate).
  const mayConnect = useMayCall(["dataSources", "create"]);

  return (
    <LayoutEditorProvider editor={editor}>
      <PageHeader
        title="Home"
        actions={
          <>
            <CustomizedChip />
            <CustomizeButton />
          </>
        }
      />
      <LayoutEditorToolbar />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{workspace.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {pluralize(objectCount, "object")} across {pluralize(dataSourceCount, "data source")}
          </p>
          {dataSourceCount === 0 && !mayConnect ? (
            <AdminOnlyNote className="mt-3">
              No data here yet. Ask an owner or admin to connect a database or the sample.
            </AdminOnlyNote>
          ) : null}
        </div>
        <Slot slot="home.main" context={{}} />
      </div>
    </LayoutEditorProvider>
  );
};
