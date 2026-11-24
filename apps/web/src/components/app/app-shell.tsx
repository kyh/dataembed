"use client";

import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { SidePanelToggle } from "@/components/side-panel/side-panel-toggle";
import { SHORTCUTS } from "@/lib/shortcuts";

import {
  AppSidebar,
  SidebarSectionsSkeleton,
  useWorkspaceName,
  WorkspaceNameSkeleton,
} from "./app-sidebar";
import type { SidebarSlots } from "./app-sidebar";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu";
import { SidebarNavigateContext } from "./sidebar-navigate-context";

const FRAME = "flex h-dvh flex-col overflow-hidden bg-background md:bg-shell-frame";

const SIDEBAR =
  "hidden w-60 shrink-0 flex-col overflow-hidden border-y border-l border-sidebar-border bg-sidebar md:mb-1.5 md:ml-1.5 md:flex md:rounded-l-[10px]";

const CONTENT =
  "flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:mr-1.5 md:mb-1.5 md:rounded-r-[10px] md:border";

export const AppShellSkeleton = () => (
  <div className={FRAME}>
    <div className="hidden h-11 shrink-0 items-center px-1.5 md:flex">
      <div className="w-60">
        <WorkspaceNameSkeleton />
      </div>
    </div>
    <div className="flex min-h-0 flex-1">
      <aside className={SIDEBAR}>
        <SidebarSectionsSkeleton />
        <div className="mt-auto border-t border-sidebar-border p-2">
          <Skeleton className="h-10" />
        </div>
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

const SearchField = () => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey);

  return (
    <button
      type="button"
      onClick={openCommandMenu}
      className="flex h-7 w-full max-w-sm items-center gap-2 rounded-lg bg-fill-hover px-2.5 text-[13px] text-muted-foreground outline-none hover:bg-fill-selected hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <SearchIcon />
      Search
      <Kbd className="ml-auto bg-transparent">{hint}</Kbd>
    </button>
  );
};

const TitleBar = ({ workspace }: { workspace: ReactNode }) => (
  <div className="hidden h-11 shrink-0 items-center gap-2 pr-2.5 md:flex">
    <div className="w-60 shrink-0 pl-3">{workspace}</div>
    <div className="flex min-w-0 flex-1 justify-center">
      <SearchField />
    </div>
    <SidePanelToggle />
  </div>
);

interface AppShellProps {
  children: ReactNode;
  sidePanel: ReactNode;
  sidebar: SidebarSlots;
}

/**
 * The window: a title bar across the frame, the sidebar joined to the page's card, and the side
 * panel as a card of its own. Below `md` the frame goes: a top bar, the sidebar in a sheet.
 */
export const AppShell = ({ children, sidePanel, sidebar }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = useWorkspaceName();
  const closeMenu = () => setMenuOpen(false);

  return (
    <CommandMenuProvider>
      <div className={FRAME}>
        <TitleBar workspace={sidebar.workspace} />
        <div className="flex min-h-0 flex-1">
          <aside className={SIDEBAR}>
            <AppSidebar slots={sidebar} />
          </aside>
          <div className={CONTENT}>
            <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2 md:hidden">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Open navigation"
                onClick={() => setMenuOpen(true)}
              >
                <MenuIcon />
              </Button>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
              <SearchIconButton />
              <SidePanelToggle />
            </div>
            <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>
          </div>
          {sidePanel}
        </div>
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <div className="flex h-full min-h-0 flex-col bg-sidebar">
              <div className="px-1.5">
                <SidebarNavigateContext value={closeMenu}>
                  {sidebar.workspace}
                </SidebarNavigateContext>
              </div>
              <AppSidebar slots={sidebar} onNavigate={closeMenu} />
            </div>
          </SheetContent>
        </Sheet>
      </div>
      <CommandMenu />
    </CommandMenuProvider>
  );
};
