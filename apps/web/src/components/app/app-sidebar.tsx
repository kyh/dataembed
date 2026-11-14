"use client";

import { Suspense, use, useId } from "react";
import type { ReactNode } from "react";
import { SearchIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";

import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { byDefaultPlace } from "@repo/contract/layout/resolve-layout";
import { CustomizeButton } from "@/components/layout/customize-button";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
  useLayoutEditorContext,
} from "@/components/layout/layout-editor";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { Slot } from "@/components/layout/slot";
import { WorkspaceSwitcher } from "@/components/team/workspace-switcher";
import { SHORTCUTS } from "@/lib/shortcuts";
import { orpc } from "@/orpc/client";

import { useOpenCommandMenu } from "./command-menu";
import { SidebarNavigate } from "./sidebar-navigate";
import { useWorkspaceSlug } from "./workspace-provider";

export const WorkspaceNameSkeleton = () => (
  <div className="flex h-12 items-center gap-2 px-3">
    <span className="size-6 shrink-0 rounded-md bg-primary" />
    <Skeleton className="h-4 w-28" />
  </div>
);

/** For the shell, inside `HydrateClient` with `workspace.get` fetched, so it never fetches again. */
export const useWorkspaceName = () => {
  const slug = useWorkspaceSlug();
  const workspace = useQuery(orpc.workspace.get.queryOptions({ input: { workspace: slug } }));
  return workspace.data?.workspace.name;
};

export const WorkspaceName = () => {
  const onNavigate = use(SidebarNavigate);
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

/** The shell names no object: its sections' options take no fields. */
const parseOptions = panelOptionsParser([]);

const asideCandidates = (layout: Layout) =>
  layout.contributions
    .filter(
      (contribution) =>
        contribution.default.slot === "shell.aside" && contribution.state === "available",
    )
    .toSorted(byDefaultPlace);

/**
 * The side panel shows its first shown section, so off hides every section in it, and on shows the
 * first candidate by default order.
 */
const SidePanelSwitch = () => {
  const { dispatch, layout, mode } = useLayoutEditorContext();
  const id = useId();
  const [first] = asideCandidates(layout);
  if (mode.kind !== "editing" || !first) {
    return null;
  }
  const aside = layout.slots.find((slot) => slot.slot === "shell.aside");
  return (
    <Field orientation="horizontal" className="mt-4 px-2">
      <Switch
        id={id}
        size="sm"
        checked={(aside?.occupant ?? null) !== null}
        onCheckedChange={(checked) => {
          if (checked) {
            dispatch({ op: { id: first.id, op: "show" }, type: "op" });
            return;
          }
          for (const section of aside?.sections ?? []) {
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

/** From the layout's server snapshot, so the server renders role-gated controls as hydrated. */
const ShellSections = () => {
  const editor = useLayoutEditor(SHELL, parseOptions);
  return (
    <LayoutEditorProvider editor={editor}>
      <LayoutEditorToolbar />
      <Slot slot="shell.sidebar" context={{}} />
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

/** In the mobile sheet, closes the sheet first. */
const SearchButton = ({ onNavigate }: { onNavigate?: () => void }) => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu);
  return (
    <button
      type="button"
      onClick={() => {
        onNavigate?.();
        openCommandMenu();
      }}
      className="flex h-7 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground/80 outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      <SearchIcon />
      Search
      <Kbd className="ml-auto">{hint}</Kbd>
    </button>
  );
};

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

export const AppSidebar = ({ onNavigate, slots }: AppSidebarProps) => (
  <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
    <SidebarNavigate value={onNavigate}>{slots.workspace}</SidebarNavigate>
    <nav
      aria-label="Workspace"
      className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2"
    >
      <SearchButton onNavigate={onNavigate} />
      <SidebarNavigate value={onNavigate}>{slots.sections}</SidebarNavigate>
    </nav>
    <div className="border-t border-sidebar-border p-2">
      <SidebarNavigate value={onNavigate}>{slots.user}</SidebarNavigate>
    </div>
  </div>
);
