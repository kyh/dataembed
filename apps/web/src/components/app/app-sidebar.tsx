"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { BotIcon, DatabaseIcon, HouseIcon, LayersIcon, PlugIcon, PlusIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { CreateObjectDialog } from "@/components/objects/create-object-dialog";
import { orpc } from "@/orpc/react";

import { AppIcon } from "./app-icon";
import { NavLink } from "./nav-link";

const SETTINGS_LINKS = [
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

const WorkspaceName = () => {
  const workspace = useQuery(orpc.workspace.get.queryOptions());
  const name = workspace.data?.workspace.name;
  return (
    <div className="flex h-12 items-center gap-2 px-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
        {name ? name.charAt(0).toUpperCase() : ""}
      </span>
      {name ? (
        <span className="truncate text-sm font-semibold">{name}</span>
      ) : (
        <Skeleton className="h-4 w-28" />
      )}
    </div>
  );
};

const ObjectLinks = ({ onNavigate }: { onNavigate?: () => void }) => {
  const objects = useQuery(orpc.objects.list.queryOptions());
  if (objects.isPending) {
    return (
      <div className="flex flex-col gap-1.5 px-2 py-1">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-5 w-28" />
      </div>
    );
  }
  if (objects.isError) {
    return <p className="px-2 text-xs text-muted-foreground">Couldn&apos;t load objects.</p>;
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

interface AppSidebarProps {
  /** Called after a link is followed (closes the mobile sheet). */
  onNavigate?: () => void;
  /** The signed-in person's menu, rendered at the bottom. */
  user: ReactNode;
}

/** Workspace navigation: home, the workspace's objects, settings, and the user menu. */
export const AppSidebar = ({ onNavigate, user }: AppSidebarProps) => {
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <WorkspaceName />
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
          <ObjectLinks onNavigate={onNavigate} />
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
      <div className="border-t border-sidebar-border p-2">{user}</div>
      <CreateObjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
};
