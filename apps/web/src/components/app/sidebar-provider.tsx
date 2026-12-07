"use client";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { useWorkspaceSlug } from "./workspace-slug.ts";

interface Picked {
  id: string;
  pathname: string;
}

interface SidebarChoice {
  collapsed: boolean;
  picked: Picked | null;
  setCollapsed: (collapsed: boolean) => void;
  setPicked: (picked: Picked) => void;
}

const SidebarContext = createContext<SidebarChoice | null>(null);

/** Which sidebar the rail opened and whether the rail and sidebar are hidden, for the shell and the pages beside it. */
export const SidebarProvider = ({ children }: { children: ReactNode }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);

  const choice = useMemo(
    () => ({ collapsed, picked, setCollapsed, setPicked }),
    [collapsed, picked],
  );

  return <SidebarContext value={choice}>{children}</SidebarContext>;
};

const shownSidebars = (layout: Layout | undefined) =>
  layout?.places
    .find((place) => place.place === "sidebar")
    ?.sections.filter((section) => section.shown) ?? [];

const openSidebarOf = ({
  layout,
  pathname,
  picked,
  slug,
}: {
  layout: Layout | undefined;
  pathname: string;
  picked: Picked | null;
  slug: string;
}) => {
  const sidebars = shownSidebars(layout);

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
 * instead), the rail button's click, the title bar's toggle (which hides the rail and the sidebar
 * together), and whether the open sidebar is this page's own (Settings on a settings page), so the
 * page needn't repeat it.
 */
export const useSidebar = () => {
  const choice = use(SidebarContext);
  const slug = useWorkspaceSlug();
  const pathname = usePathname();

  const layout = useQuery(
    orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace: slug } }),
  ).data?.layout;

  const collapsed = choice?.collapsed ?? false;

  const { marked, open } = openSidebarOf({
    layout,
    pathname,
    picked: choice?.picked ?? null,
    slug,
  });

  const select = (id: string) => {
    choice?.setPicked({ id, pathname });
  };

  const toggle = () => choice?.setCollapsed(!collapsed);

  const showsThisPage =
    !collapsed && (appRegistry.panel(open?.id ?? "")?.opensAt?.({ pathname, slug }) ?? false);

  return {
    collapsed,
    marked,
    open,
    select,
    showsThisPage,
    sidebars: shownSidebars(layout),
    toggle,
  };
};
