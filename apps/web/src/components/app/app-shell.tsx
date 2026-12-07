"use client";

import { Button } from "@repo/ui/components/button";
import { Logo } from "@repo/ui/components/logo";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { cn } from "cn";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { BesideToggle } from "#/components/beside/beside-toggle.tsx";
import {
  LayoutEditorProvider,
  useLayout,
  useLayoutEditor,
} from "#/components/layout/layout-editor.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { ShellEditorColumn, useWorkspaceName } from "./app-sidebar.tsx";
import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu.tsx";
import { PageSurfaceContext } from "./page-surface-context.ts";
import { SHELL } from "./shell-layout.ts";
import { ShellSidebar, ShellSidebarSkeleton } from "./shell-sidebar.tsx";
import { ShellTabs } from "./shell-tabs.tsx";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import { SidebarProvider, useSidebar } from "./sidebar-provider.tsx";
import { ThemeStyle } from "./theme-style.tsx";
import { TitleBar } from "./title-bar.tsx";

const CARD =
  "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:mr-2 md:mb-2 md:rounded-lg md:border md:shadow-[inset_0_1px_0_var(--highlight)]";

const SIDEBAR_FRAME = "flex h-dvh overflow-hidden bg-background md:bg-shell-frame";

const FLAT_FRAME = "flex h-dvh flex-col overflow-hidden bg-background";

const FLAT_CONTENT = "relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background";

export const AppShellSkeleton = () => (
  <div data-frame="sidebar" className={SIDEBAR_FRAME}>
    <ShellSidebarSkeleton variant="window" />
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="hidden h-10 shrink-0 md:block" />
      <div className="flex min-h-0 flex-1">
        <div className={CARD} />
      </div>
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

const parseOptions = panelOptionsParser([]);

const ShellEditor = ({ children }: { children: ReactNode }) => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return (
    <LayoutEditorProvider editor={editor}>
      <SidebarProvider editing={editor.mode.kind === "editing"}>{children}</SidebarProvider>
    </LayoutEditorProvider>
  );
};

interface AppShellProps {
  beside: ReactNode;
  children: ReactNode;
  /** What opens over the page: the record sheet's slot. */
  modal: ReactNode;
  /** The workspace and account menu. */
  user: ReactNode;
}

const PhoneBar = ({ onMenu }: { onMenu: () => void }) => (
  <div className="flex h-12 shrink-0 items-center gap-1 border-b px-1 md:hidden">
    <Button variant="ghost" size="icon-sm" aria-label="Open navigation" onClick={onMenu}>
      <MenuIcon />
    </Button>
    <span className="flex min-w-0 flex-1 items-center gap-2 text-title font-[560]">
      <Logo aria-hidden="true" className="size-4.5 shrink-0" />
      <span className="truncate">{siteConfig.name}</span>
    </span>
    <SearchIconButton />
    <BesideToggle />
  </div>
);

const AppFrame = ({ beside, children, modal, user }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const name = useWorkspaceName();
  const frame = useLayout(SHELL).template?.frame ?? "sidebar";
  const { display } = useSidebar();

  const closeMenu = () => {
    setMenuOpen(false);
  };

  const openMenu = () => {
    setMenuOpen(true);
  };

  const page = <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>;

  const sheet = (
    <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
      <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SidebarNavigateContext value={closeMenu}>
          <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
            <ShellSidebar variant="sheet" user={user} />
          </div>
        </SidebarNavigateContext>
      </SheetContent>
    </Sheet>
  );

  if (frame === "sidebar") {
    return (
      <CommandMenuProvider>
        <ThemeStyle />
        <div data-frame={frame} className={SIDEBAR_FRAME}>
          <ShellSidebar variant="window" user={user} />
          <div className="flex min-w-0 flex-1 flex-col">
            <TitleBar />
            <div className="flex min-h-0 flex-1">
              <div
                ref={setSurface}
                className={cn(
                  CARD,
                  "transition-[margin-left] duration-250 ease-standard",
                  display === "hidden" && "md:ml-2",
                )}
              >
                <PhoneBar onMenu={openMenu} />
                {page}
              </div>
              {beside}
            </div>
          </div>
          {sheet}
        </div>
        <PageSurfaceContext value={surface}>{modal}</PageSurfaceContext>
        <CommandMenu />
      </CommandMenuProvider>
    );
  }

  return (
    <CommandMenuProvider>
      <ThemeStyle />
      <div data-frame={frame} className={FLAT_FRAME}>
        <ShellTabs
          name={name}
          end={
            <>
              <BesideToggle />
              {user}
            </>
          }
        />
        <div className="flex min-h-0 flex-1">
          <ShellEditorColumn />
          <div ref={setSurface} className={FLAT_CONTENT}>
            <PhoneBar onMenu={openMenu} />
            {page}
          </div>
          {beside}
        </div>
        {sheet}
      </div>
      <PageSurfaceContext value={surface}>{modal}</PageSurfaceContext>
      <CommandMenu />
    </CommandMenuProvider>
  );
};

/**
 * The window in its template's frame, under the shell's one editor (Customize, from any frame).
 * `sidebar`: the rail and the sidebar its button opens on the window, their height; beside them the
 * open pages' tabs, and under those the page as a card. `tabs`: a bar of tabs across the top, the
 * page flush. What's beside the page is a card of its own. Below `md` each goes to a top bar, and
 * the rail and sidebar to a sheet.
 */
export const AppShell = (props: AppShellProps) => (
  <ShellEditor>
    <AppFrame {...props} />
  </ShellEditor>
);
