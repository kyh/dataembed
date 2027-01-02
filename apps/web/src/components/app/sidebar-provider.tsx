"use client";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { usePathname } from "next/navigation";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useLayout } from "#/components/layout/layout-editor.tsx";
import { shownSections } from "#/components/layout/layout-place.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import { useShellFrame } from "./shell-frame.ts";
import { SHELL } from "./shell-layout.ts";
import type { SidebarDisplay } from "./sidebar-display.ts";
import { sidebarDisplayOf } from "./sidebar-display.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

interface Picked {
  id: string;
  pathname: string;
}

interface SidebarChoice {
  display: SidebarDisplay;
  picked: Picked | null;
  setCollapsed: (collapsed: boolean) => void;
  setPicked: (picked: Picked) => void;
}

const SidebarContext = createContext<SidebarChoice | null>(null);

/**
 * Which sidebar the rail opened and what the rail and sidebar draw, for the shell and the pages
 * beside it. `editing` is the shell editor's: while it edits, the sidebar draws the editor and stays
 * as it was.
 */
export const SidebarProvider = ({
  children,
  editing,
}: {
  children: ReactNode;
  editing: boolean;
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const framed = useShellFrame() === "editor";
  const display = sidebarDisplayOf({ collapsed, editing, framed });

  const choice = useMemo<SidebarChoice>(
    () => ({ display, picked, setCollapsed, setPicked }),
    [display, picked],
  );

  return <SidebarContext value={choice}>{children}</SidebarContext>;
};

const openSidebarOf = ({
  layout,
  pathname,
  picked,
  slug,
}: {
  layout: Layout;
  pathname: string;
  picked: Picked | null;
  slug: string;
}) => {
  const sidebars = shownSections(layout, "sidebar");

  const chosen =
    picked?.pathname === pathname
      ? sidebars.find((section) => section.id === picked.id)
      : undefined;

  const owner = sidebars.find(
    (section) => appRegistry.panel(section.id)?.opensAt?.({ pathname, slug }) === true,
  );

  const open = chosen ?? owner ?? sidebars[0] ?? null;

  return { marked: open !== null && open === (chosen ?? owner), open };
};

/**
 * The sidebars as the rail lists them, the open one and whether the rail marks it (picked, or this
 * page's own; not the first one shown on a page no sidebar owns, whose rail link is marked
 * instead), what the sidebar draws, the rail button's click and the title bar's toggle (which hides
 * the rail and the sidebar together; both refused while the editor shows), and whether the open
 * sidebar is this page's own (Settings on a settings page), so the page needn't repeat it.
 */
export const useSidebar = () => {
  const choice = use(SidebarContext);
  const slug = useWorkspaceSlug();
  const pathname = usePathname();
  const layout = useLayout(SHELL);
  const display = choice?.display ?? "sections";

  const { marked, open } = openSidebarOf({
    layout,
    pathname,
    picked: choice?.picked ?? null,
    slug,
  });

  const select = (id: string) => {
    if (display !== "editor") {
      choice?.setPicked({ id, pathname });
    }
  };

  const toggle = () => {
    if (display !== "editor") {
      choice?.setCollapsed(display === "sections");
    }
  };

  const showsThisPage =
    display !== "hidden" &&
    (appRegistry.panel(open?.id ?? "")?.opensAt?.({ pathname, slug }) ?? false);

  return {
    display,
    marked,
    open,
    select,
    showsThisPage,
    sidebars: shownSections(layout, "sidebar"),
    toggle,
  };
};
