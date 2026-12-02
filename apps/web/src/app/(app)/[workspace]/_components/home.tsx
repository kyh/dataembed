"use client";

import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { pluralize } from "@repo/contract/text";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useSetPageContext } from "#/components/app/page-context.tsx";
import { PageHeader } from "#/components/app/page-header.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
} from "#/components/layout/layout-editor.tsx";
import { LayoutPlace, shownSectionIds } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { orpc } from "#/orpc/client.ts";

const HOME: LayoutTarget = { surface: "home" };

const parseOptions = panelOptionsParser([]);

const HOME_TAB = { icon: "house", title: "Home" };

const SectionSkeleton = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-2">
    <Skeleton className="h-5 w-24" />
    {children}
  </div>
);

const FEED_ROWS = [1, 2, 3, 4, 5];

export const HomeSkeleton = () => (
  <>
    <PageHeader title="Home" tab={HOME_TAB} />
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-56" />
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
          <div className="divide-y rounded-card border bg-fill-hover">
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

export const Home = () => {
  const slug = useWorkspaceSlug();

  const summary = useSuspenseQuery(
    orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
  );

  const editor = useLayoutEditor(HOME, parseOptions);
  useSetPageContext({ page: "home", sections: shownSectionIds(editor.layout) });
  const { dataSourceCount, objectCount, workspace } = summary.data;
  const mayConnect = useMayCall(["dataSources", "connect"]);

  return (
    <LayoutEditorProvider editor={editor}>
      <PageHeader
        title="Home"
        tab={HOME_TAB}
        actions={
          <>
            <LayoutJustMeChip />
            <CustomizeButton />
          </>
        }
      />
      <LayoutEditorToolbar />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
        <div>
          <h2 className="text-xl leading-7 font-[600] tracking-[-0.025em] text-balance">
            {workspace.name}
          </h2>
          <p className="mt-0.5 text-(length:--ui-text) text-muted-foreground">
            {pluralize(objectCount, "object")} across {pluralize(dataSourceCount, "data source")}
          </p>
          {dataSourceCount === 0 && !mayConnect ? (
            <AdminOnlyNote className="mt-3">
              No data here yet. Ask an owner or admin to connect a database or the sample.
            </AdminOnlyNote>
          ) : null}
        </div>
        <LayoutPlace place="home" context={{}} />
      </div>
    </LayoutEditorProvider>
  );
};
