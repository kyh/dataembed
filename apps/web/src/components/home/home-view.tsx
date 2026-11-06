"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { PageHeader } from "@/components/app/page-header";
import { useSetPageContext } from "@/components/app/page-context";
import { CustomizeButton } from "@/components/layout/customize-button";
import { CustomizedChip } from "@/components/layout/customized-chip";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
} from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot } from "@/components/layout/slot";
import { orpc } from "@/orpc/client";

const HOME: LayoutTarget = { surface: "home" };

/** The home page names no object: its sections' options take no fields. */
const parseOptions = panelOptionsParser([]);

/** The sections the page shows, in order (the copilot reads them from the page context). */
const shownSections = (layout: Layout) =>
  layout.slots.flatMap((slot) =>
    slot.sections.filter((section) => section.shown).map((section) => section.id),
  );

export const HomeViewSkeleton = () => (
  <>
    <PageHeader title="Home" />
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  </>
);

/**
 * The workspace home: its name and size, then the sections of its layout (`home.main`: objects,
 * getting-started steps and recent activity by default), which people customize for themselves
 * or for everyone. The page settles the summary and the layout on the server and prefetches what
 * the sections read; its Suspense fallback is the skeleton.
 */
export const HomeView = () => {
  const summary = useSuspenseQuery(orpc.workspace.get.queryOptions({ input: {} }));
  const editor = useLayoutEditor(HOME, parseOptions);
  useSetPageContext({ page: "home", sections: shownSections(editor.layout) });
  const { dataSourceCount, objectCount, workspace } = summary.data;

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
            {formatCount(objectCount)} {pluralNoun(objectCount, "object")} across{" "}
            {formatCount(dataSourceCount)} {pluralNoun(dataSourceCount, "data source")}
          </p>
        </div>
        <Slot slot="home.main" context={{}} />
      </div>
    </LayoutEditorProvider>
  );
};
