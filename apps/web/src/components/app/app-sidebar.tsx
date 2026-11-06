"use client";

import { use } from "react";
import type { ReactNode } from "react";
import { HouseIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import {
  SETTINGS_SECTIONS,
  objectHref,
  settingsHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";

import { WorkspaceSwitcher } from "@/components/team/workspace-switcher";
import { orpc } from "@/orpc/client";
import { useCreateObject } from "@/plugins/create-object-provider";

import { useOpenCommandMenu } from "./command-menu";
import { NavLink } from "./nav-link";
import { SidebarNavigate } from "./sidebar-navigate";
import { useWorkspaceSlug } from "./workspace-provider";

const SectionLabel = ({ action, children }: { action?: ReactNode; children: ReactNode }) => (
  <div className="flex h-7 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
    <span>{children}</span>
    {action}
  </div>
);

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

/** The object links before the layout's server snapshot streams in. */
export const ObjectLinksSkeleton = () => (
  <div className="flex flex-col gap-1.5 px-2 py-1">
    <Skeleton className="h-5 w-32" />
    <Skeleton className="h-5 w-24" />
    <Skeleton className="h-5 w-28" />
  </div>
);

/** A link per object; hydrated from the layout's snapshot of `objects.list`, like `WorkspaceName`. */
export const ObjectLinks = () => {
  const onNavigate = use(SidebarNavigate);
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: {} }));
  if (objects.isPending) {
    return <ObjectLinksSkeleton />;
  }
  if (objects.isError) {
    return <p className="px-2 text-xs text-muted-foreground">Couldn&apos;t load objects.</p>;
  }
  return (
    <>
      {objects.data.objects.map((object) => (
        <NavLink
          key={object.id}
          href={objectHref(workspace, object.slug)}
          matchPrefix
          onNavigate={onNavigate}
        >
          <Icon name={object.icon} />
          <span className="truncate">{object.labelPlural}</span>
        </NavLink>
      ))}
    </>
  );
};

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
  /** The object links (`ObjectLinks` with the layout's snapshot). */
  objects: ReactNode;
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

/** Workspace navigation: home, the workspace's objects, settings, and the user menu. */
export const AppSidebar = ({ onNavigate, slots }: AppSidebarProps) => {
  const createObject = useCreateObject();
  const workspace = useWorkspaceSlug();

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <SidebarNavigate value={onNavigate}>{slots.workspace}</SidebarNavigate>
      <nav
        aria-label="Workspace"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-2"
      >
        <div className="flex flex-col gap-px">
          <SearchButton onNavigate={onNavigate} />
          <NavLink href={workspacePath(workspace)} onNavigate={onNavigate}>
            <HouseIcon />
            Home
          </NavLink>
        </div>
        <div className="flex flex-col gap-px">
          <SectionLabel
            action={
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="New object"
                      onClick={createObject}
                    />
                  }
                >
                  <PlusIcon />
                </TooltipTrigger>
                <TooltipContent>New object</TooltipContent>
              </Tooltip>
            }
          >
            Objects
          </SectionLabel>
          <SidebarNavigate value={onNavigate}>{slots.objects}</SidebarNavigate>
        </div>
        <div className="flex flex-col gap-px">
          <SectionLabel>Settings</SectionLabel>
          {SETTINGS_SECTIONS.map((section) => (
            <NavLink
              key={section.section}
              href={settingsHref(workspace, section.section)}
              matchPrefix
              onNavigate={onNavigate}
            >
              <Icon name={section.icon} />
              {section.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <div className="border-t border-sidebar-border p-2">{slots.user}</div>
    </div>
  );
};
