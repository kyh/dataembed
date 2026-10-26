"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  PlusIcon,
  RotateCwIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/components/sonner";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "cn";

import type { WorkspaceMembership } from "@repo/contract/workspace/workspace-schema";
import { reloadPage } from "@/components/app/reload-button";
import { routeErrorKind } from "@/components/app/route-error-kind";
import { initialOf } from "@/lib/initial";
import { isTabStale, orpc } from "@/orpc/react";

import { CreateWorkspaceDialog } from "./create-workspace-dialog";
import { ROLE_LABELS } from "./team-labels";
import { useSwitchWorkspace } from "./use-workspace-mutations";

/** A workspace's initial in a small square, as the sidebar shows it. */
export const WorkspaceInitial = ({ className, name }: { className?: string; name: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground",
      className,
    )}
  >
    {initialOf(name)}
  </span>
);

const MenuNote = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
    {children}
  </div>
);

const WorkspaceItems = ({
  enabled,
  onSwitch,
}: {
  /** The list loads once the menu is first opened. */
  enabled: boolean;
  onSwitch: (workspace: WorkspaceMembership) => void;
}) => {
  const list = useQuery(orpc.workspace.list.queryOptions({ enabled }));
  if (list.isPending) {
    return (
      <MenuNote>
        <Spinner className="size-4" />
        Loading workspaces…
      </MenuNote>
    );
  }
  // A failed refetch keeps showing the list it had; only a list never loaded shows the failure.
  if (list.data === undefined) {
    // The out-of-date note as in the sidebar's object links, with Reload as an item of the menu
    // so the keyboard reaches it.
    return routeErrorKind(list.error) === "stale" ? (
      <>
        <MenuNote>This tab is out of date.</MenuNote>
        <DropdownMenuItem onClick={reloadPage}>
          <RotateCwIcon />
          Reload
        </DropdownMenuItem>
      </>
    ) : (
      <MenuNote>Couldn&apos;t load your workspaces.</MenuNote>
    );
  }
  return (
    <>
      {list.data.workspaces.map((workspace) => (
        // Choosing the current one only closes the menu (`handleSwitch`), unless this tab is out
        // of date: it still marks current a workspace its session has since moved away from, and
        // opening that one again is how the tab gets back to it.
        <DropdownMenuItem
          key={workspace.id}
          aria-current={workspace.current ? "true" : undefined}
          onClick={() => onSwitch(workspace)}
        >
          <WorkspaceInitial name={workspace.name} className="size-5 text-[10px]" />
          <span className="min-w-0 flex-1 truncate" title={workspace.name}>
            {workspace.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {ROLE_LABELS[workspace.role]}
          </span>
          <CheckIcon
            aria-label={workspace.current ? "Current workspace" : undefined}
            className={cn("shrink-0", workspace.current ? "opacity-100" : "opacity-0")}
          />
        </DropdownMenuItem>
      ))}
    </>
  );
};

interface WorkspaceSwitcherProps {
  /** The workspace this page shows. */
  name: string;
  /** Called after a link is followed (closes the mobile navigation sheet). */
  onNavigate?: () => void;
}

/**
 * The sidebar's workspace name as a menu: the person's workspaces (choosing one makes it the
 * session's and opens it with a full page load), creating one, and links to the team and the
 * workspace's settings. The list is read again each time the menu opens, so it never offers a
 * stale choice; in a tab that is out of date, that read is refused, and the tab reloads (or, with
 * something unsaved on the page, says it is out of date: see `createStaleTabGuard`).
 */
export const WorkspaceSwitcher = ({ name, onNavigate }: WorkspaceSwitcherProps) => {
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [creating, setCreating] = useState(false);
  const switchTo = useSwitchWorkspace();
  // Stays busy after success: the other workspace is loading.
  const switching = switchTo.isPending || switchTo.isSuccess;

  const handleSwitch = (workspace: WorkspaceMembership) => {
    // Opening the workspace already open would reload home, losing this page and what's typed.
    if (workspace.current && !isTabStale()) {
      return;
    }
    switchTo.mutate(workspace.id, {
      onError: (error) => toast.error(error.message),
    });
  };

  return (
    <>
      <div className="flex h-12 items-center px-1.5">
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) {
              setOpened(true);
              // Refetched as the menu mounts it (or at once, if it is still mounted).
              void queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() });
            }
          }}
        >
          <DropdownMenuTrigger
            disabled={switching}
            className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-sidebar-accent"
          >
            <WorkspaceInitial name={name} />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
            {switching ? (
              <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
          </DropdownMenuTrigger>
          {/* Wider than the trigger, so workspace names have room. */}
          <DropdownMenuContent className="w-72 max-w-[calc(100vw-1rem)]">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              <WorkspaceItems enabled={opened} onSwitch={handleSwitch} />
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setCreating(true)}>
              <PlusIcon />
              Create workspace…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/settings/members" />} onClick={onNavigate}>
              <UsersIcon />
              Members
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href="/settings/workspace" />} onClick={onNavigate}>
              <SettingsIcon />
              Workspace settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
};
