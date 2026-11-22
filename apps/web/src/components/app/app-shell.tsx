"use client";

import { Button } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { Skeleton } from "@repo/ui/components/skeleton";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  AppSidebar,
  SidebarSectionsSkeleton,
  useWorkspaceName,
  WorkspaceNameSkeleton,
} from "./app-sidebar";
import type { SidebarSlots } from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";

export const AppShellSkeleton = () => (
  <div className="flex h-dvh overflow-hidden bg-background">
    <aside className="hidden w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex">
      <WorkspaceNameSkeleton />
      <div className="px-2">
        <Skeleton className="h-7" />
      </div>
      <SidebarSectionsSkeleton />
      <div className="mt-auto border-t border-sidebar-border p-2">
        <Skeleton className="h-12" />
      </div>
    </aside>
    <div className="min-w-0 flex-1" />
  </div>
);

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
  children: ReactNode;
  sidePanel: ReactNode;
  sidebar: SidebarSlots;
}

export const AppShell = ({ children, sidePanel, sidebar }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useWorkspaceName();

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
            <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
            <SearchButton />
          </div>
          <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>
        </div>
        {sidePanel}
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
