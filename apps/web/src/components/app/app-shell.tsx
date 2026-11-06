"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { MenuIcon, SearchIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";

import { AppSidebar, SidebarSectionsSkeleton, WorkspaceNameSkeleton } from "./app-sidebar";
import type { SidebarSlots } from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";

/** The frame while a workspace's own streams in: its sidebar's place, the page's empty. */
export const AppShellSkeleton = () => (
  <div className="flex h-dvh overflow-hidden bg-background">
    <aside className="hidden w-60 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
      <WorkspaceNameSkeleton />
      <SidebarSectionsSkeleton />
    </aside>
    <div className="min-w-0 flex-1" />
  </div>
);

/** The small screens' header button that opens the command menu. */
const SearchButton = () => {
  const openCommandMenu = useOpenCommandMenu();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Search"
      className="ml-auto"
      onClick={openCommandMenu}
    >
      <SearchIcon />
    </Button>
  );
};

interface AppShellProps {
  /**
   * The side panel docked on the right (`ShellAside`: the shell layout's `shell.aside` occupant,
   * with the layout's snapshot), streamed in by the layout.
   */
  aside: ReactNode;
  children: ReactNode;
  /**
   * The sidebar's workspace name, its sections (the shell layout) and the user menu, streamed in
   * by the layout.
   */
  sidebar: SidebarSlots;
}

/**
 * The app frame: the sidebar on the left (a sheet on small screens), the page in the middle, and
 * the side panel docked on the right (the copilot, unless it is off or hidden); the command menu
 * (⌘K) opens over it.
 */
export const AppShell = ({ aside, children, sidebar }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <CommandMenuProvider>
      <div className="flex h-dvh overflow-hidden bg-background">
        <aside className="hidden w-60 shrink-0 border-r border-sidebar-border md:block">
          <AppSidebar slots={sidebar} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2 md:hidden">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Open navigation"
              onClick={() => setMenuOpen(true)}
            >
              <MenuIcon />
            </Button>
            <span className="text-sm font-semibold">Dataembed</span>
            <SearchButton />
          </div>
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>
        </div>
        {aside}
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetContent side="left" className="w-72 p-0" showCloseButton={false}>
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <AppSidebar slots={sidebar} onNavigate={() => setMenuOpen(false)} />
          </SheetContent>
        </Sheet>
      </div>
      <CommandMenu />
    </CommandMenuProvider>
  );
};
