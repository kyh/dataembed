"use client";

import { frameOf } from "@repo/contract/theme/theme-schema";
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
  SIDEBAR_COLUMN,
  SidebarSectionsSkeleton,
  useWorkspaceName,
} from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";
import { ShellTabs } from "./shell-tabs";
import { SidebarNavigateContext } from "./sidebar-navigate-context";
import { ThemeStyle } from "./theme-style";
import { TitleBar } from "./title-bar";
import { useWorkspaceSlug } from "./workspace-provider";

const FRAME = "flex h-dvh flex-col overflow-hidden bg-background md:bg-shell-frame";

const CONTENT =
  "flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:mr-2 md:mb-2 md:rounded-xl md:border md:shadow-xs";

const TABS_FRAME = "flex h-dvh flex-col overflow-hidden bg-background";

const TABS_CONTENT = "flex min-w-0 flex-1 flex-col overflow-hidden bg-background";

const useFrame = () => {
  const workspace = useWorkspaceSlug();

  const theme = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout.theme;

  return frameOf(theme?.theme ?? {});
};

export const AppShellSkeleton = () => (
  <div className={FRAME}>
    <div className="hidden h-11 shrink-0 md:block" />
    <div className="flex min-h-0 flex-1">
      <div className="hidden w-13 shrink-0 md:block" />
      <aside data-sidebar="" className={SIDEBAR_COLUMN}>
        <SidebarSectionsSkeleton />
      </aside>
      <div className={CONTENT} />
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

/**
 * The window, after Superego's and in Paradev's frame: a title bar across the top with the open
 * pages' tabs, then the rail and the open sidebar on the frame, the page's card, and what's beside
 * the page as a card of its own. Below `md` the frame goes: a top bar, and the rail and sidebar in a
 * sheet.
 */
export const AppShell = ({ beside, children, user }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useWorkspaceName();
  const tabs = useFrame() === "tabs";

  const closeMenu = () => {
    setMenuOpen(false);
  };

  return (
    <CommandMenuProvider>
      <ThemeStyle />
      <FrameEditor tabs={tabs}>
        <div className={tabs ? TABS_FRAME : FRAME}>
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
          ) : (
            <TitleBar />
          )}
          <div className="flex min-h-0 flex-1">
            {tabs ? <ShellEditorColumn /> : <ShellNavigation variant="window" user={user} />}
            <div className={tabs ? TABS_CONTENT : CONTENT}>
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
                  <ShellNavigation variant="sheet" user={user} />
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
