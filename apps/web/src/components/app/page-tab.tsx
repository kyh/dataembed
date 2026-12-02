"use client";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { openTab } from "./open-tabs.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

interface PageTabProps {
  /** The tab's glyph, before its title: an icon's name. */
  icon?: string;
  /**
   * The page's own path under the workspace, when another route can show over it (a record's sheet
   * over its object): the page keeps this tab, and opens none while the address is the other's.
   */
  path?: `/${string}`;
  /** The section whose pages share one tab, as Settings does: its first path segment. */
  section?: string;
  title: string;
}

/** Keeps this page's tab open in the tab strip while the page is shown. Renders nothing. */
export const PageTab = ({ icon, path, section, title }: PageTabProps) => {
  const workspace = useWorkspaceSlug();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = search === "" ? pathname : `${pathname}?${search}`;
  const root = section === undefined ? null : `/${workspace}/${section}`;
  const id = root !== null && pathname.startsWith(root) ? root : pathname;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the open tabs live in this browser's storage, outside React: the page shown writes its tab there
  useEffect(() => {
    if (path === undefined || workspacePath(workspace, path) === pathname) {
      openTab(workspace, { href, icon, id, title });
    }
  }, [workspace, href, icon, id, path, pathname, title]);

  return null;
};
