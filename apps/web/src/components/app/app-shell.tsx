"use client";

import { Button } from "@repo/ui/components/button";
import { Logo } from "@repo/ui/components/logo";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { cn } from "cn";
import { MenuIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { useChatBar } from "#/components/chat-bar/chat-bar-provider.tsx";
import { ChatBarSkeleton, ShellChatBar } from "#/components/chat-bar/chat-bar.tsx";
import { LayoutEditorProvider, useLayoutEditor } from "#/components/layout/layout-editor.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { CommandMenu, CommandMenuProvider, useOpenCommandMenu } from "./command-menu.tsx";
import { PageSurfaceContext } from "./page-surface-context.ts";
import { useShellFrame } from "./shell-frame.ts";
import { SHELL } from "./shell-layout.ts";
import { ShellSidebar } from "./shell-sidebar.tsx";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import { SidebarProvider, useSidebar } from "./sidebar-provider.tsx";
import { ThemeStyle } from "./theme-style.tsx";
import { TitleBar } from "./title-bar.tsx";

const CARD = "relative isolate flex min-w-0 flex-1 flex-col overflow-hidden bg-background";

const FRAMED_CARD = "md:mr-2 md:rounded-card md:shadow-(--edge)";

const WINDOW = "flex h-dvh overflow-hidden bg-background";

export const AppShellSkeleton = () => (
  <div className={WINDOW}>
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <div className={CARD} />
      </div>
      <ChatBarSkeleton />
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
  </div>
);

const AppFrame = ({ children, modal, user }: AppShellProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const { display } = useSidebar();
  const bar = useChatBar();
  const framed = useShellFrame() === "editor" || display === "editor";

  const closeMenu = () => {
    setMenuOpen(false);
  };

  const openMenu = () => {
    setMenuOpen(true);
  };

  const foldBar = () => {
    bar?.send("folded");
  };

  const page = <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</main>;

  const sheet = (
    <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
      <SheetContent side="left" className="w-72 gap-0" showCloseButton={false}>
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SidebarNavigateContext value={closeMenu}>
          <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
            <ShellSidebar variant="sheet" user={user} />
          </div>
        </SidebarNavigateContext>
      </SheetContent>
    </Sheet>
  );

  return (
    <CommandMenuProvider>
      <ThemeStyle />
      <div className={cn(WINDOW, framed && "md:bg-shell-frame")}>
        {framed ? <ShellSidebar variant="window" user={user} /> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          {framed ? <TitleBar /> : null}
          <div className="flex min-h-0 flex-1">
            <div
              ref={setSurface}
              onClickCapture={foldBar}
              className={cn(
                CARD,
                framed && FRAMED_CARD,
                framed && "transition-[margin-left] duration-250 ease-standard",
                framed && display === "hidden" && "md:ml-2",
              )}
            >
              {framed ? <PhoneBar onMenu={openMenu} /> : null}
              {page}
            </div>
          </div>
          <ShellChatBar user={user} />
        </div>
        {sheet}
      </div>
      <PageSurfaceContext value={surface}>
        <div className="contents" onClickCapture={foldBar}>
          {modal}
        </div>
      </PageSurfaceContext>
      <CommandMenu />
    </CommandMenuProvider>
  );
};

/**
 * The window, under the shell's one editor (Customize): the page alone over the chat bar, or, in
 * the `editor` frame and while Customize is open, the rail and the sidebar its button opens on the
 * window, their height; beside them the open pages' tabs, and under those the page as a
 * card. The chat bar keeps a strip of its own under the page, so it covers nothing until its
 * conversation opens; pressing the page folds that again. Below `md` the page goes under a top bar,
 * and the rail and sidebar to a sheet.
 */
export const AppShell = (props: AppShellProps) => (
  <ShellEditor>
    <AppFrame {...props} />
  </ShellEditor>
);
