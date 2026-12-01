"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { openTab } from "./open-tabs.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

interface PageTabProps {
  /** The section whose pages share one tab, as Settings does: its first path segment. */
  section?: string;
  title: string;
}

/** Keeps this page's tab open in the title bar while the page is shown. Renders nothing. */
export const PageTab = ({ section, title }: PageTabProps) => {
  const workspace = useWorkspaceSlug();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = search === "" ? pathname : `${pathname}?${search}`;
  const root = section === undefined ? null : `/${workspace}/${section}`;
  const id = root !== null && pathname.startsWith(root) ? root : pathname;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the open tabs live in this browser's storage, outside React: the page shown writes its tab there
  useEffect(() => {
    openTab(workspace, { href, id, title });
  }, [workspace, href, id, title]);

  return null;
};
