"use client";

import { use, useState } from "react";
import Link from "next/link";
import {
  ChevronsUpDownIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react";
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

import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { authClient } from "@/auth/auth-client";
import { initialOf } from "@/lib/initial";

import { SidebarNavigate } from "./sidebar-navigate";
import { themeSchema, useTheme } from "./theme";
import { useWorkspaceSlug } from "./workspace-provider";

interface UserMenuProps {
  email: string;
  name: string;
}

const signOutAndLeave = async () => {
  try {
    await authClient.signOut();
  } finally {
    window.location.assign("/");
  }
};

const THEMES = [
  { icon: SunIcon, label: "Light", value: "light" },
  { icon: MoonIcon, label: "Dark", value: "dark" },
  { icon: MonitorIcon, label: "System", value: "system" },
] as const;

/**
 * The signed-in person: name and email, the workspace's settings, the theme picker, and sign out.
 * Settings is always here (O36), so a sidebar whose Settings section is hidden still reaches them.
 */
export const UserMenu = ({ email, name }: UserMenuProps) => {
  const [signingOut, setSigningOut] = useState(false);
  const { setTheme, theme } = useTheme();
  const workspace = useWorkspaceSlug();
  const onNavigate = use(SidebarNavigate);
  const initial = initialOf(name.trim() || email);

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOutAndLeave();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-sidebar-accent">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{name || email}</span>
          <span className="block truncate text-xs text-muted-foreground">{email}</span>
        </span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuLinkItem
          closeOnClick
          render={<Link href={settingsHref(workspace, "workspace")} onNavigate={onNavigate} />}
        >
          <SettingsIcon />
          Settings
        </DropdownMenuLinkItem>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => {
              const parsed = themeSchema.safeParse(value);
              if (parsed.success) {
                setTheme(parsed.data);
              }
            }}
          >
            {THEMES.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <option.icon />
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={signingOut} onClick={handleSignOut}>
          <LogOutIcon />
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
