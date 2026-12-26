"use client";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
} from "@repo/ui/components/dropdown-menu";
import { AppWindowIcon, GlobeIcon } from "lucide-react";
import Link from "next/link";

import { siteConfig } from "#/lib/site-config.ts";

import { useWorkspaceName } from "./app-sidebar.tsx";
import { ThemeItems, WorkspaceMenuContent, WorkspaceMenuTrigger } from "./workspace-menu-parts.tsx";

/** `WorkspaceMenu` in the public demo, whose visitor has no account there: the ways out, and the theme. */
export const VisitorMenu = ({ signedIn }: { signedIn: boolean }) => {
  const name = useWorkspaceName();

  return (
    <DropdownMenu>
      <WorkspaceMenuTrigger label={`${name ?? "Demo"}: public demo`} name={name} />
      <WorkspaceMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col">
            <span className="truncate text-(length:--ui-text) text-foreground">{name}</span>
            <span className="truncate text-xs font-normal">Public demo, read-only</span>
          </DropdownMenuLabel>
          <DropdownMenuLinkItem
            closeOnClick
            render={<Link href={signedIn ? APP_ENTRY_PATH : "/auth/register"} />}
          >
            <AppWindowIcon />
            {signedIn ? "Your workspace" : "Get your own"}
          </DropdownMenuLinkItem>
          <DropdownMenuLinkItem closeOnClick render={<Link href="/" />}>
            <GlobeIcon />
            About {siteConfig.name}
          </DropdownMenuLinkItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <ThemeItems />
      </WorkspaceMenuContent>
    </DropdownMenu>
  );
};
