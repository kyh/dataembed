"use client";

import { settingsHref } from "@repo/contract/workspace/workspace-paths";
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
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { useMutation } from "@tanstack/react-query";
import {
  ChevronsUpDownIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
  UserIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { use } from "react";

import { authClient } from "@/auth/auth-client";
import { useLeaving } from "@/hooks/use-leaving";
import { initialOf } from "@/lib/initial";

import { DesktopNotificationsToggle } from "./desktop-notifications";
import { RailContext } from "./rail-context";
import { SidebarNavigateContext } from "./sidebar-navigate-context";
import { useWorkspaceSlug } from "./workspace-provider";

interface UserMenuProps {
  email: string;
  name: string;
}

const THEMES = [
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
  { icon: MonitorIcon, label: "System", value: "system" },
] as const;

/**
 * The signed-in person: name and email, the workspace's settings, their account, the theme picker,
 * the Mac app's notifications switch (in the app alone), and sign out.
 * Settings is always here, so a sidebar whose Settings section is hidden still reaches them.
 */
export const UserMenu = ({ email, name }: UserMenuProps) => {
  const signOut = useMutation({
    mutationFn: () => authClient.signOut({ fetchOptions: { throw: true } }),
    onSuccess: () => {
      window.location.assign("/");
    },
  });

  const signingOut = useLeaving(signOut);
  const { setTheme, theme } = useTheme();
  const workspace = useWorkspaceSlug();
  const onNavigate = use(SidebarNavigateContext);
  const inRail = use(RailContext);
  const initial = initialOf(name.trim() || email);

  const avatar = (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
      {initial}
    </span>
  );

  return (
    <DropdownMenu>
      {inRail ? (
        <DropdownMenuTrigger
          aria-label={`${name || email}, account and theme`}
          className="flex size-9 items-center justify-center rounded-[10px] outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill-selected"
        >
          {avatar}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-fill-selected">
          {avatar}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{name || email}</span>
            <span className="block truncate text-xs text-muted-foreground">{email}</span>
          </span>
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        side={inRail ? "right" : "top"}
        align={inRail ? "end" : "start"}
        className="w-56"
      >
        <DropdownMenuLinkItem
          closeOnClick
          render={<Link href={settingsHref(workspace, "general")} onNavigate={onNavigate} />}
        >
          <SettingsIcon />
          Settings
        </DropdownMenuLinkItem>
        <DropdownMenuLinkItem
          closeOnClick
          render={<Link href={settingsHref(workspace, "account")} onNavigate={onNavigate} />}
        >
          <UserIcon />
          Account
        </DropdownMenuLinkItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
            {THEMES.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <option.icon />
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DesktopNotificationsToggle />
        <DropdownMenuItem disabled={signingOut} onClick={() => signOut.mutate()}>
          <LogOutIcon />
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
