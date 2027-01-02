"use client";

import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { pluralize } from "@repo/contract/text";
import { useMayCall } from "@repo/plugin-sdk/app";
import {
  Onboarding,
  OnboardingDescription,
  OnboardingHeader,
  OnboardingMain,
  OnboardingPreview,
  OnboardingTitle,
} from "@repo/ui/components/onboarding";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useSuspenseQuery } from "@tanstack/react-query";

import { useSetPageContext } from "#/components/app/page-context.tsx";
import { PageTab } from "#/components/app/page-tab.tsx";
import { SHELL } from "#/components/app/shell-layout.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { ConnectStart } from "#/components/data-sources/connect-start.tsx";
import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayout,
  useLayoutEditor,
} from "#/components/layout/layout-editor.tsx";
import { LayoutPlace, shownSectionIds } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { AppPreview } from "#/components/views/app-preview.tsx";
import { ViewGallery } from "#/components/views/view-gallery.tsx";
import { orpc } from "#/orpc/client.ts";

const HOME: LayoutTarget = { surface: "home" };

const parseOptions = panelOptionsParser([]);

export const HomeSkeleton = () => (
  <>
    <PageTab icon="house" title="Home" />
    <Onboarding>
      <OnboardingMain>
        <div className="mb-7 flex flex-col items-center gap-2.5">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-96 rounded-card" />
      </OnboardingMain>
      <OnboardingPreview>
        <AppPreview icon={null} title={null} />
      </OnboardingPreview>
    </Onboarding>
  </>
);

const Overview = () => {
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
      <PageTab icon="house" title="Home" />
      <LayoutEditorToolbar />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
        <div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h1 className="min-w-0 flex-1 text-xl leading-7 font-[600] tracking-[-0.025em] text-balance wrap-anywhere">
              {workspace.name}
            </h1>
            <LayoutJustMeChip />
            <CustomizeButton />
          </div>
          <p className="mt-0.5 text-(length:--ui-text) text-muted-foreground">
            {pluralize(objectCount, "object")} across {pluralize(dataSourceCount, "data source")}
          </p>
          {dataSourceCount === 0 && !mayConnect ? (
            <AdminOnlyNote className="mt-3">
              No data here yet. Ask an owner or admin to connect a database or a demo.
            </AdminOnlyNote>
          ) : null}
        </div>
        <LayoutPlace place="home" context={{}} />
      </div>
    </LayoutEditorProvider>
  );
};

const NoDataYet = () => (
  <Onboarding>
    <OnboardingMain aria-label="No data here yet">
      <OnboardingHeader>
        <OnboardingTitle>No data here yet</OnboardingTitle>
        <OnboardingDescription>
          Ask an owner or admin to connect a database or a demo.
        </OnboardingDescription>
      </OnboardingHeader>
    </OnboardingMain>
    <OnboardingPreview>
      <AppPreview icon={null} title={null} />
    </OnboardingPreview>
  </Onboarding>
);

/** No data yet: connecting some, or whom to ask. Then a view to pick; in the editor, the workspace's overview. */
export const Home = () => {
  const workspace = useWorkspaceSlug();
  const summary = useSuspenseQuery(orpc.workspaces.get.queryOptions({ input: { workspace } }));
  const { frame } = useLayout(SHELL);
  const mayConnect = useMayCall(["dataSources", "connect"]);

  if (summary.data.dataSourceCount === 0 && mayConnect) {
    return <ConnectStart />;
  }

  if (frame === "editor") {
    return <Overview />;
  }

  return summary.data.dataSourceCount === 0 ? <NoDataYet /> : <ViewGallery />;
};
