"use client";

import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { byDefaultPlace } from "@repo/contract/layout/resolve-layout";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { Suspense, use, useId } from "react";
import type { ReactNode } from "react";

import { CustomizeButton } from "@/components/layout/customize-button";
import { LayoutJustMeChip } from "@/components/layout/just-me-chip";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
  useLayoutEditorContext,
} from "@/components/layout/layout-editor";
import { LayoutSlot } from "@/components/layout/layout-slot";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { WorkspaceSwitcher } from "@/components/workspace/workspace-switcher";
import { orpc } from "@/orpc/client";

import { SidebarNavigateContext } from "./sidebar-navigate-context";
import { useWorkspaceSlug } from "./workspace-provider";

export const WorkspaceNameSkeleton = () => (
  <div className="flex h-11 items-center gap-2 px-3">
    <span className="size-6 shrink-0 rounded-md bg-primary" />
    <Skeleton className="h-4 w-28" />
  </div>
);

/** For the shell, inside `HydrateClient` with `workspaces.get` fetched, so it never fetches again. */
export const useWorkspaceName = () => {
  const slug = useWorkspaceSlug();
  const workspace = useQuery(orpc.workspaces.get.queryOptions({ input: { workspace: slug } }));

  return workspace.data?.workspace.name;
};

export const WorkspaceName = () => {
  const onNavigate = use(SidebarNavigateContext);
  const name = useWorkspaceName();

  return name === undefined ? (
    <WorkspaceNameSkeleton />
  ) : (
    <WorkspaceSwitcher name={name} onNavigate={onNavigate} />
  );
};

export const SidebarSectionsSkeleton = () => (
  <div className="flex flex-col gap-1.5 px-2 py-1">
    <Skeleton className="h-5 w-32" />
    <Skeleton className="h-5 w-24" />
    <Skeleton className="h-5 w-28" />
  </div>
);

const SHELL: LayoutTarget = { surface: "shell" };

const parseOptions = panelOptionsParser([]);

const sidePanelCandidates = (layout: Layout) =>
  layout.contributions
    .filter(
      (contribution) =>
        contribution.default.slot === "shell.sidePanel" && contribution.state === "available",
    )
    .toSorted(byDefaultPlace);

const SidePanelSwitch = () => {
  const { dispatch, layout, mode } = useLayoutEditorContext();
  const id = useId();
  const [first] = sidePanelCandidates(layout);

  if (mode.kind !== "editing" || !first) {
    return null;
  }

  const sidePanel = layout.slots.find((slot) => slot.slot === "shell.sidePanel");

  return (
    <Field orientation="horizontal" className="mt-4 px-2">
      <Switch
        id={id}
        size="sm"
        checked={(sidePanel?.occupant ?? null) !== null}
        onCheckedChange={(checked) => {
          if (checked) {
            dispatch({ op: { id: first.id, op: "show" }, type: "op" });

            return;
          }

          for (const section of sidePanel?.sections ?? []) {
            if (section.hiddenBy === null) {
              dispatch({ op: { id: section.id, op: "hide" }, type: "op" });
            }
          }
        }}
      />
      <FieldLabel htmlFor={id} className="font-normal">
        Show side panel
      </FieldLabel>
    </Field>
  );
};

const ShellSections = () => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return (
    <LayoutEditorProvider editor={editor}>
      <LayoutEditorToolbar />
      <div className="px-2 pb-2 empty:hidden">
        <LayoutJustMeChip />
      </div>
      <LayoutSlot slot="shell.sidebar" context={{}} />
      <SidePanelSwitch />
      <div className="sticky bottom-0 mt-auto hidden bg-sidebar pt-4 md:block">
        <CustomizeButton label="Customize sidebar" />
      </div>
    </LayoutEditorProvider>
  );
};

export const SidebarSections = () => (
  <Suspense fallback={<SidebarSectionsSkeleton />}>
    <ShellSections />
  </Suspense>
);

export interface SidebarSlots {
  sections: ReactNode;
  user: ReactNode;
  workspace: ReactNode;
}

interface AppSidebarProps {
  /** Closes the mobile sheet as a link navigates. */
  onNavigate?: () => void;
  slots: SidebarSlots;
}

/** The sidebar's sections and the account at its foot; the workspace sits above it, in the title bar. */
export const AppSidebar = ({ onNavigate, slots }: AppSidebarProps) => (
  <div className="flex h-full min-h-0 flex-col text-sidebar-foreground">
    <nav
      aria-label="Workspace"
      className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pt-2 pb-2"
    >
      <SidebarNavigateContext value={onNavigate}>{slots.sections}</SidebarNavigateContext>
    </nav>
    <div className="border-t border-sidebar-border p-1.5">
      <SidebarNavigateContext value={onNavigate}>{slots.user}</SidebarNavigateContext>
    </div>
  </div>
);
