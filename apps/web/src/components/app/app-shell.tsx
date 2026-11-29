"use client";

import type { Frame } from "@repo/contract/layout/layout-schema";
import { Button } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { useQuery } from "@tanstack/react-query";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { BesideToggle } from "@/components/beside/beside-toggle";
import { orpc } from "@/orpc/client";

import {
  ShellEditor,
  ShellEditorColumn,
  ShellNavigation,
  SidebarSectionsSkeleton,
  useWorkspaceName,
} from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";
import { SHELL_SIDEBAR_COLUMN, ShellSidebar } from "./shell-sidebar";
import { ShellTabs } from "./shell-tabs";
import { SidebarNavigateContext } from "./sidebar-navigate-context";
import { ThemeStyle } from "./theme-style";
import { TitleBar } from "./title-bar";
import { useWorkspaceSlug } from "./workspace-provider";

const RAIL_FRAME = "flex h-dvh flex-col overflow-hidden bg-background md:bg-shell-frame";

const RAIL_CONTENT =
  "flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:mr-2 md:mb-2 md:rounded-xl md:border md:shadow-xs";

const FLAT_FRAME = "flex h-dvh flex-col overflow-hidden bg-background";

const FLAT_CONTENT = "flex min-w-0 flex-1 flex-col overflow-hidden bg-background";

const useFrame = () => {
  const workspace = useWorkspaceSlug();

  const template = useQuery(
    orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }),
  ).data?.layout.template;

  return template?.frame ?? "sidebar";
};

export const AppShellSkeleton = () => (
  <div className={FLAT_FRAME}>
    <div className="flex min-h-0 flex-1">
      <aside data-sidebar="" className={SHELL_SIDEBAR_COLUMN}>
        <div className="h-13 shrink-0 border-b border-sidebar-border" />
        <SidebarSectionsSkeleton />
      </aside>
      <div className={FLAT_CONTENT} />
    </div>
  </div>
);

const SearchIconButton = () => {
  const openCommandMenu = useOpenCommandMenu();

  return (
    <Button variant="ghost" size="icon-sm" aria-label="Search" onClick={openCommandMenu}>
      <SearchIcon />
    </Button>
  );
};

const FrameEditor = ({ children, tabs }: { children: ReactElement; tabs: boolean }) =>
  tabs ? <ShellEditor>{children}</ShellEditor> : children;

interface AppShellProps {
  beside: ReactNode;
  children: ReactNode;
  /** The workspace and account menu. */
  user: ReactNode;
}

const Navigation = ({ frame, user }: { frame: Frame; user: ReactNode }) => {
  if (frame === "tabs") {
    return <ShellEditorColumn />;
  }

  return frame === "rail" ? (
    <ShellNavigation variant="window" user={user} />
  ) : (
    <ShellSidebar variant="window" user={user} />
  );
};

/**
 * The window in its template's frame. `sidebar`: one sidebar the window's height, the page flush
 * beside it. `rail`, after Superego's and in Paradev's frame: a title bar with the open pages' tabs,
 * the rail and the open sidebar on the frame, the page as a card. `tabs`: a bar of tabs across the
 * top. What's beside the page is a card of its own. Below `md` each goes to a top bar, and its
 * navigation in a sheet.
 */
export const AppShell = ({ beside, children, user }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useWorkspaceName();
  const frame = useFrame();
  const tabs = frame === "tabs";
  const rail = frame === "rail";

  const closeMenu = () => {
    setMenuOpen(false);
  };

  return (
    <CommandMenuProvider>
      <ThemeStyle />
      <FrameEditor tabs={tabs}>
        <div data-frame={frame} className={rail ? RAIL_FRAME : FLAT_FRAME}>
          {tabs ? (
            <ShellTabs
              name={name}
              end={
                <>
                  <BesideToggle />
                  {user}
                </>
              }
            />
          ) : null}
          {rail ? <TitleBar /> : null}
          <div className="flex min-h-0 flex-1">
            <Navigation frame={frame} user={user} />
            <div className={rail ? RAIL_CONTENT : FLAT_CONTENT}>
              <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2 md:hidden">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Open navigation"
                  onClick={() => {
                    setMenuOpen(true);
                  }}
                >
                  <MenuIcon />
                </Button>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                <SearchIconButton />
                <BesideToggle />
              </div>
              <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>
            </div>
            {beside}
          </div>
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <SidebarNavigateContext value={closeMenu}>
                <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
                  {frame === "sidebar" ? (
                    <ShellSidebar variant="sheet" user={user} />
                  ) : (
                    <ShellNavigation variant="sheet" user={user} />
                  )}
                </div>
              </SidebarNavigateContext>
            </SheetContent>
          </Sheet>
        </div>
      </FrameEditor>
      <CommandMenu />
    </CommandMenuProvider>
  );
};
