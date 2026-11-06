"use client";

import { Suspense, use, useId } from "react";
import type { ReactNode } from "react";
import { SearchIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";

import type {
  Layout,
  LayoutContributionInfo,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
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
import { orpc } from "@/orpc/client";

import { useOpenCommandMenu } from "./command-menu";
import { SidebarNavigate } from "./sidebar-navigate";

/** The workspace name before the layout's server snapshot streams in. */
export const WorkspaceNameSkeleton = () => (
  <div className="flex h-12 items-center gap-2 px-3">
    <span className="size-6 shrink-0 rounded-md bg-primary" />
    <Skeleton className="h-4 w-28" />
  </div>
);

/**
 * The workspace's name, opening the workspace switcher. The layout renders it inside
 * `HydrateClient` with `workspace.get` already fetched, so it hydrates from the server's snapshot
 * rather than fetching again — the page's own reads of that query then hydrate against the same
 * data.
 */
export const WorkspaceName = () => {
  const onNavigate = use(SidebarNavigate);
  const workspace = useQuery(orpc.workspace.get.queryOptions({ input: {} }));
  const name = workspace.data?.workspace.name;
  return name === undefined ? (
    <WorkspaceNameSkeleton />
  ) : (
    <WorkspaceSwitcher name={name} onNavigate={onNavigate} />
  );
};

/** The sidebar's sections before the shell layout is read. */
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

/** An unplaced section sorts as if declared at this order (as the contract's resolver does). */
const UNPLACED_ORDER = 100;

const defaultOrderOf = (contribution: LayoutContributionInfo) =>
  contribution.default.placed ? contribution.default.order : UNPLACED_ORDER;

/** The side panel's candidates this workspace can show, in their default order. */
const asideCandidates = (layout: Layout) =>
  layout.contributions
    .filter(
      (contribution) =>
        contribution.default.slot === "shell.aside" && contribution.state === "available",
    )
    .toSorted((a, b) => defaultOrderOf(a) - defaultOrderOf(b) || a.rank - b.rank);

/**
 * Edit mode's "Show side panel" (O35): the side panel shows its first shown section, so off hides
 * every section placed in it, and on shows the first candidate by default order. Absent when the
 * workspace has nothing it could show there.
 */
const SidePanelSwitch = () => {
  const { dispatch, draft, layout, wide } = useLayoutEditorContext();
  const id = useId();
  const [first] = asideCandidates(layout);
  if (!draft || !wide || !first) {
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

/**
 * The shell layout's sidebar sections (`shell.sidebar`: home, the objects and settings by
 * default) and their edit mode: the toolbar, the side-panel switch and, at the bottom, "Customize
 * sidebar". Read from the layout's server snapshot (the shell layout, `objects.list` and
 * `workspace.get`), so the server renders the sections, and the role-gated controls among them,
 * as the hydrated sidebar does.
 */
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

/** The sidebar's sections, with their skeleton while the shell layout loads. */
export const SidebarSections = () => (
  <Suspense fallback={<SidebarSectionsSkeleton />}>
    <ShellSections />
  </Suspense>
);

/** Opens the command menu (⌘K); in the mobile sheet, it closes the sheet first. */
const SearchButton = ({ onNavigate }: { onNavigate?: () => void }) => {
  const openCommandMenu = useOpenCommandMenu();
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
      <Kbd className="ml-auto">⌘K</Kbd>
    </button>
  );
};

/** The sidebar's request-time parts, streamed in by the layout. */
export interface SidebarSlots {
  /** The sections (`SidebarSections` with the layout's snapshot). */
  sections: ReactNode;
  /** The signed-in person's menu, rendered at the bottom. */
  user: ReactNode;
  /** The workspace name (`WorkspaceName` with the layout's snapshot). */
  workspace: ReactNode;
}

interface AppSidebarProps {
  /** Runs as one of its links navigates in this tab (closes the mobile sheet). */
  onNavigate?: () => void;
  slots: SidebarSlots;
}

/** Workspace navigation: search, the shell layout's sections, and the user menu. */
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
