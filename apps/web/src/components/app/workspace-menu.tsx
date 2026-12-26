"use client";

import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { NotReady } from "@repo/plugin-sdk/read-state";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Spinner } from "@repo/ui/components/spinner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowLeftRightIcon,
  CheckIcon,
  LogOutIcon,
  PlusIcon,
  RotateCwIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import type { ReactNode } from "react";

import { authClient } from "#/auth/auth-client.ts";
import { CreateWorkspaceDialog } from "#/components/workspace/create-workspace-dialog.tsx";
import { ROLE_LABELS } from "#/components/workspace/role-labels.ts";
import { useLeaving } from "#/hooks/use-leaving.ts";
import { orpc } from "#/orpc/client.ts";

import { useWorkspaceName } from "./app-sidebar.tsx";
import { DesktopNotificationsToggle } from "./desktop-notifications.tsx";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import {
  ThemeItems,
  WorkspaceInitial,
  WorkspaceMenuContent,
  WorkspaceMenuTrigger,
} from "./workspace-menu-parts.tsx";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const MenuNote = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
    {children}
  </div>
);

const WorkspacesFallback = ({ read }: { read: NotReady }) => {
  switch (read.kind) {
    case "loading": {
      return (
        <MenuNote>
          <Spinner className="size-4" />
          Loading workspaces…
        </MenuNote>
      );
    }

    case "unavailable": {
      return <MenuNote>{read.failure.message}</MenuNote>;
    }

    case "failed": {
      return (
        <>
          <MenuNote>{read.failure.message}</MenuNote>
          <DropdownMenuItem
            closeOnClick={false}
            onClick={() => {
              read.retry();
            }}
          >
            <RotateCwIcon />
            Try again
          </DropdownMenuItem>
        </>
      );
    }

    default: {
      return read satisfies never;
    }
  }
};

const WorkspaceItems = ({ onNavigate }: { onNavigate?: () => void }) => {
  const current = useWorkspaceSlug();

  const read = readStateOf(
    useQuery({ ...orpc.workspaces.list.queryOptions({ input: {} }), refetchOnMount: "always" }),
  );

  if (read.kind !== "ready") {
    return <WorkspacesFallback read={read} />;
  }

  return (
    <>
      {read.data.workspaces.map((workspace) => {
        const isCurrent = workspace.slug === current;

        return (
          <DropdownMenuLinkItem
            key={workspace.id}
            aria-current={isCurrent ? "page" : undefined}
            closeOnClick
            render={<Link href={workspacePath(workspace.slug)} onNavigate={onNavigate} />}
          >
            <WorkspaceInitial name={workspace.name} className="size-5 text-[9px]" />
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

interface WorkspaceMenuProps {
  email: string;
  name: string;
}

/**
 * The workspace and the person in it, at the rail's head (the bar's end, in the `tabs` frame): the
 * workspace's settings and members, another workspace or a new one, their account, the theme, the
 * Mac app's notifications switch (in the app alone), and sign out. Settings is always here, so a
 * rail whose Settings button is hidden still reaches them.
 */
export const WorkspaceMenu = ({ email, name }: WorkspaceMenuProps) => {
  const signOut = useMutation({
    mutationFn: async () => await authClient.signOut(),
    onSuccess: () => {
      window.location.assign("/");
    },
  });

  const signingOut = useLeaving(signOut);
  const workspace = useWorkspaceSlug();
  const workspaceName = useWorkspaceName();
  const onNavigate = use(SidebarNavigateContext);
  const [creating, setCreating] = useState(false);
  const person = name.trim() || email;

  const link = (section: Parameters<typeof settingsHref>[1]) => (
    <Link href={settingsHref(workspace, section)} onNavigate={onNavigate} />
  );

  return (
    <>
      <DropdownMenu>
        <WorkspaceMenuTrigger
          label={`${workspaceName ?? "Workspace"} and ${person}: workspace and account`}
          name={workspaceName}
        />
        <WorkspaceMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col">
              <span className="truncate text-(length:--ui-text) text-foreground">
                {workspaceName}
              </span>
              <span className="truncate text-xs font-normal">{person}</span>
            </DropdownMenuLabel>
            <DropdownMenuLinkItem closeOnClick render={link("general")}>
              <SettingsIcon />
              Settings
            </DropdownMenuLinkItem>
            <DropdownMenuLinkItem closeOnClick render={link("members")}>
              <UsersIcon />
              Members
            </DropdownMenuLinkItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ArrowLeftRightIcon />
                Switch workspace
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-72 max-w-[calc(100vw-1rem)]">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
                  <WorkspaceItems onNavigate={onNavigate} />
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  <PlusIcon />
                  Create workspace…
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLinkItem closeOnClick render={link("account")}>
            <UserIcon />
            Account
          </DropdownMenuLinkItem>
          <ThemeItems />
          <DropdownMenuSeparator />
          <DesktopNotificationsToggle />
          <DropdownMenuItem
            disabled={signingOut}
            onClick={() => {
              signOut.mutate();
            }}
          >
            <LogOutIcon />
            {signingOut ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </WorkspaceMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
};
