"use client";

import { Button } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { BesideToggle } from "@/components/beside/beside-toggle";

import {
  ShellNavigation,
  SIDEBAR_COLUMN,
  SidebarSectionsSkeleton,
  useWorkspaceName,
} from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";
import { SidebarNavigateContext } from "./sidebar-navigate-context";
import { TitleBar } from "./title-bar";

const FRAME = "flex h-dvh flex-col overflow-hidden bg-background md:bg-shell-frame";

const CONTENT =
  "flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:mr-1.5 md:mb-1.5 md:rounded-[10px] md:border md:[[data-sidebar]+&]:rounded-l-none";

export const AppShellSkeleton = () => (
  <div className={FRAME}>
    <div className="hidden h-11 shrink-0 md:block" />
    <div className="flex min-h-0 flex-1">
      <div className="hidden w-[52px] shrink-0 md:block" />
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

interface AppShellProps {
  beside: ReactNode;
  children: ReactNode;
  /** The workspace and account menu. */
  user: ReactNode;
}

/**
 * The window, after Superego's and in Paradev's frame: a title bar across the top with the open
 * pages' tabs, then the rail, the open sidebar joined to the page's card, and what's beside the
 * page as a card of its own. Below `md` the frame goes: a top bar, and the rail and sidebar in a
 * sheet.
 */
export const AppShell = ({ beside, children, user }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useWorkspaceName();

  const closeMenu = () => {
    setMenuOpen(false);
  };

  return (
    <CommandMenuProvider>
      <div className={FRAME}>
        <TitleBar />
        <div className="flex min-h-0 flex-1">
          <ShellNavigation variant="window" user={user} />
          <div className={CONTENT}>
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
      <CommandMenu />
    </CommandMenuProvider>
  );
};
