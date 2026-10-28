"use client";

import { createContext, use, useState } from "react";
import type { ReactNode } from "react";
import {
  BotIcon,
  DatabaseIcon,
  HouseIcon,
  LayersIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { CreateObjectDialog } from "@/components/objects/create-object-dialog";
import { WorkspaceSwitcher } from "@/components/team/workspace-switcher";
import { initialOf } from "@/lib/initial";
import { orpc } from "@/orpc/react";

import { AppIcon } from "./app-icon";
import { NavLink } from "./nav-link";
import { ReloadButton } from "./reload-button";
import { routeErrorKind } from "./route-error-kind";

const SETTINGS_LINKS = [
  { href: "/settings/workspace", icon: SettingsIcon, label: "General" },
  { href: "/settings/members", icon: UsersIcon, label: "Members" },
  { href: "/settings/data-sources", icon: DatabaseIcon, label: "Data sources" },
  { href: "/settings/objects", icon: LayersIcon, label: "Objects" },
  { href: "/settings/plugins", icon: PlugIcon, label: "Plugins" },
  { href: "/settings/ai", icon: BotIcon, label: "AI & agents" },
] as const;

const SectionLabel = ({ action, children }: { action?: ReactNode; children: ReactNode }) => (
  <div className="flex h-7 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
    <span>{children}</span>
    {action}
  </div>
);

/**
 * Closes the mobile navigation sheet after a link is followed. A context rather than a prop: the
 * object links and the workspace switcher are rendered by the layout on the server, which can't
 * hand them a callback.
 */
const SidebarNavigate = createContext<(() => void) | undefined>(undefined);

const WorkspaceNameView = ({ name }: { name: string | undefined }) => (
  <div className="flex h-12 items-center gap-2 px-3">
    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
      {name ? initialOf(name) : ""}
    </span>
    {name ? (
      <span className="truncate text-sm font-semibold">{name}</span>
    ) : (
      <Skeleton className="h-4 w-28" />
    )}
  </div>
);

/** The workspace name before the layout's server snapshot streams in. */
export const WorkspaceNameSkeleton = () => <WorkspaceNameView name={undefined} />;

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
    <WorkspaceNameView name={undefined} />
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
  const objects = useQuery(orpc.objects.list.queryOptions({ input: {} }));
  if (objects.isPending) {
    return <ObjectLinksSkeleton />;
  }
  if (objects.isError) {
    return routeErrorKind(objects.error) === "stale" ? (
      <div className="flex items-center justify-between gap-2 px-2 text-xs text-muted-foreground">
        <span>This tab is out of date.</span>
        <ReloadButton size="xs" />
      </div>
    ) : (
      <p className="px-2 text-xs text-muted-foreground">Couldn&apos;t load objects.</p>
    );
  }
  return (
    <>
      {objects.data.objects.map((object) => (
        <NavLink
          key={object.id}
          href={`/objects/${object.slug}`}
          matchPrefix
          onNavigate={onNavigate}
        >
          <AppIcon name={object.icon} />
          <span className="truncate">{object.labelPlural}</span>
        </NavLink>
      ))}
    </>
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
  /** Called after a link is followed (closes the mobile sheet). */
  onNavigate?: () => void;
  slots: SidebarSlots;
}

/** Workspace navigation: home, the workspace's objects, settings, and the user menu. */
export const AppSidebar = ({ onNavigate, slots }: AppSidebarProps) => {
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <SidebarNavigate value={onNavigate}>{slots.workspace}</SidebarNavigate>
      <nav
        aria-label="Workspace"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pb-2"
      >
        <div className="flex flex-col gap-px">
          <NavLink href="/home" onNavigate={onNavigate}>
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
                      onClick={() => setCreating(true)}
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
          {SETTINGS_LINKS.map((link) => (
            <NavLink key={link.href} href={link.href} matchPrefix onNavigate={onNavigate}>
              <link.icon />
              {link.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <div className="border-t border-sidebar-border p-2">{slots.user}</div>
      <CreateObjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
};
