"use client";

import { settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { NotReady } from "@repo/plugin-sdk/read-state";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Spinner } from "@repo/ui/components/spinner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowLeftRightIcon,
  CheckIcon,
  ChevronUpIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RotateCwIcon,
  SettingsIcon,
  SunIcon,
  SunMoonIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { use, useState } from "react";
import type { ReactNode } from "react";

import { authClient } from "#/auth/auth-client.ts";
import { CreateWorkspaceDialog } from "#/components/workspace/create-workspace-dialog.tsx";
import { ROLE_LABELS } from "#/components/workspace/role-labels.ts";
import { useLeaving } from "#/hooks/use-leaving.ts";
import { initialOf } from "#/lib/initial.ts";
import { orpc } from "#/orpc/client.ts";

import { useWorkspaceName } from "./app-sidebar.tsx";
import { DesktopNotificationsToggle } from "./desktop-notifications.tsx";
import { NavStyleContext } from "./nav-style-context.ts";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const THEMES = [
  { icon: MonitorIcon, label: "System", value: "system" },
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
] as const;

const WorkspaceInitial = ({ className, name }: { className?: string; name: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-[650] tracking-[0.02em] text-primary-foreground shadow-[0_0_0_1px_var(--border)] select-none",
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

const MENU_SIDES = { list: "top", rail: "right", tab: "bottom" } as const;

/**
 * The workspace and the person in it, at the sidebar's foot (the rail's, in the `rail` frame): the
 * workspace's settings and members, another workspace or a new one, their account, the theme, the
 * Mac app's notifications switch (in the app alone), and sign out. Settings is always here, so a
 * rail whose Settings button is hidden still reaches them.
 */
export const WorkspaceMenu = ({ email, name }: WorkspaceMenuProps) => {
  const signOut = useMutation({
    mutationFn: async () => await authClient.signOut({ fetchOptions: { throw: true } }),
    onSuccess: () => {
      window.location.assign("/");
    },
  });

  const signingOut = useLeaving(signOut);
  const { setTheme, theme } = useTheme();
  const workspace = useWorkspaceSlug();
  const workspaceName = useWorkspaceName();
  const onNavigate = use(SidebarNavigateContext);
  const navStyle = use(NavStyleContext);
  const inRail = navStyle !== "list";
  const [creating, setCreating] = useState(false);
  const person = name.trim() || email;

  const initial =
    workspaceName === undefined ? (
      <Skeleton className="size-7 rounded-full" />
    ) : (
      <WorkspaceInitial name={workspaceName} />
    );

  const link = (section: Parameters<typeof settingsHref>[1]) => (
    <Link href={settingsHref(workspace, section)} onNavigate={onNavigate} />
  );

  return (
    <>
      <DropdownMenu>
        {inRail ? (
          <DropdownMenuTrigger
            aria-label={`${workspaceName ?? "Workspace"} and ${person}: workspace and account`}
            className="flex size-9 items-center justify-center rounded-[10px] outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill-selected"
          >
            {initial}
          </DropdownMenuTrigger>
        ) : (
          <DropdownMenuTrigger className="group flex h-11 w-full items-center gap-2.5 rounded-[9px] pr-2.5 pl-1.5 text-left outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill-hover">
            {initial}
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="truncate text-(length:--ui-text) leading-4 font-medium">
                {workspaceName}
              </span>
              <span className="truncate text-xs leading-[15px] text-subtle-foreground">
                {email}
              </span>
            </span>
            <ChevronUpIcon className="size-3 shrink-0 text-muted-foreground group-hover:text-muted-foreground group-aria-expanded:text-muted-foreground" />
          </DropdownMenuTrigger>
        )}
        <DropdownMenuContent
          side={MENU_SIDES[navStyle]}
          align={inRail ? "end" : "start"}
          className={inRail ? "w-60" : "w-54"}
        >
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
          <DropdownMenuGroup className="flex h-7.5 items-center gap-2 pr-1 pl-2">
            <SunMoonIcon aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
            <DropdownMenuLabel className="flex-1 p-0 text-(length:--ui-text) font-normal text-foreground">
              Theme
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={theme}
              onValueChange={setTheme}
              className="flex gap-px rounded-md bg-fill-selected p-0.5"
            >
              {THEMES.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  aria-label={option.label}
                  title={option.label}
                  closeOnClick={false}
                  className="size-5.5 min-h-0 justify-center rounded-[5px] p-0 focus:bg-fill-hover data-checked:bg-background data-checked:shadow-lift [&_svg:not([class*='size-'])]:size-3.5 data-checked:[&_svg]:text-foreground *:data-[slot=dropdown-menu-radio-item-indicator]:hidden"
                >
                  <option.icon />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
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
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </>
  );
};
