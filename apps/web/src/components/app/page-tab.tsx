"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { openTab } from "./open-tabs";
import { useWorkspaceSlug } from "./workspace-provider";

interface PageTabProps {
  /** The section whose pages share one tab, as Settings does: its first path segment. */
  section?: string;
  title: string;
}

/** Keeps this page's tab open in the title bar while the page is shown. Renders nothing. */
export const PageTab = ({ section, title }: PageTabProps) => {
  const workspace = useWorkspaceSlug();
  const pathname = usePathname();
  const root = section === undefined ? null : `/${workspace}/${section}`;
  const id = root !== null && pathname.startsWith(root) ? root : pathname;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the open tabs live in this browser's storage, outside React: the page shown writes its tab there
  useEffect(() => {
    openTab(workspace, { href: pathname, id, title });
  }, [workspace, pathname, id, title]);

  return null;
};
