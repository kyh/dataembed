"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronsUpDownIcon, PlusIcon, SettingsIcon, UsersIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Spinner } from "@repo/ui/components/spinner";
import { cn } from "cn";

import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { initialOf } from "@/lib/initial";
import { orpc } from "@/orpc/client";

import { CreateWorkspaceDialog } from "./create-workspace-dialog";
import { ROLE_LABELS } from "./team-labels";

/** A workspace's initial in a small square, as the sidebar shows it. */
const WorkspaceInitial = ({ className, name }: { className?: string; name: string }) => (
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
  onNavigate,
}: {
  /** The list loads once the menu is first opened. */
  enabled: boolean;
  onNavigate?: () => void;
}) => {
  const current = useWorkspaceSlug();
  const list = useQuery(orpc.workspace.list.queryOptions({ enabled, input: {} }));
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
    return <MenuNote>Couldn&apos;t load your workspaces.</MenuNote>;
  }
  return (
    <>
      {list.data.workspaces.map((workspace) => {
        const isCurrent = workspace.slug === current;
        return (
          <DropdownMenuLinkItem
            key={workspace.id}
            aria-current={isCurrent ? "page" : undefined}
            closeOnClick
            render={<Link href={workspacePath(workspace.slug)} onNavigate={onNavigate} />}
          >
            <WorkspaceInitial name={workspace.name} className="size-5 text-[10px]" />
            <span className="min-w-0 flex-1 truncate" title={workspace.name}>
              {workspace.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {ROLE_LABELS[workspace.role]}
            </span>
            <CheckIcon
              aria-label={isCurrent ? "Current workspace" : undefined}
              className={cn("shrink-0", isCurrent ? "opacity-100" : "opacity-0")}
            />
          </DropdownMenuLinkItem>
        );
      })}
    </>
  );
};

interface WorkspaceSwitcherProps {
  /** The workspace this page shows. */
  name: string;
  /** Runs as one of its links navigates in this tab (closes the mobile navigation sheet). */
  onNavigate?: () => void;
}

/**
 * The sidebar's workspace name as a menu: the person's workspaces, each a link to its home (every
 * page names its workspace in its URL, so opening another is plain navigation, and other tabs
 * keep theirs), creating one, and links to the team and the workspace's settings. The list is
 * read again each time the menu opens, so it never offers a stale choice.
 */
export const WorkspaceSwitcher = ({ name, onNavigate }: WorkspaceSwitcherProps) => {
  const queryClient = useQueryClient();
  const workspace = useWorkspaceSlug();
  const [opened, setOpened] = useState(false);
  const [creating, setCreating] = useState(false);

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
          <DropdownMenuTrigger className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-sidebar-accent">
            <WorkspaceInitial name={name} />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
            <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          {/* Wider than the trigger, so workspace names have room. */}
          <DropdownMenuContent className="w-72 max-w-[calc(100vw-1rem)]">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              <WorkspaceItems enabled={opened} onNavigate={onNavigate} />
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setCreating(true)}>
              <PlusIcon />
              Create workspace…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLinkItem
              closeOnClick
              render={<Link href={settingsHref(workspace, "members")} onNavigate={onNavigate} />}
            >
              <UsersIcon />
              Members
            </DropdownMenuLinkItem>
            <DropdownMenuLinkItem
              closeOnClick
              render={<Link href={settingsHref(workspace, "workspace")} onNavigate={onNavigate} />}
            >
              <SettingsIcon />
              Workspace settings
            </DropdownMenuLinkItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
};
