"use client";

import { createContext, use, useEffect } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";

import { onNotAMember } from "@/orpc/client";

/** The workspace the pages below show, by slug: `WorkspaceProvider` provides it. */
export const WorkspaceSlug = createContext<string | null>(null);

/**
 * The slug of the workspace the page shows: its URL's first segment, which every link within
 * the workspace starts with (`objectHref(workspace, "deals")`) and every call in it names
 * (`workspace`). Only for a workspace's pages.
 */
export const useWorkspaceSlug = () => {
  const slug = use(WorkspaceSlug);
  if (slug === null) {
    throw new Error("useWorkspaceSlug is only for the pages of a workspace.");
  }
  return slug;
};

/**
 * Wraps a workspace's pages: which workspace they show. A call refused because the person is no
 * longer a member of its workspace (removed while the page was open) re-renders the page on the
 * server, which then finds no such workspace for them.
 */
export const WorkspaceProvider = ({ children, slug }: { children: ReactNode; slug: string }) => {
  const router = useRouter();
  useEffect(
    () =>
      onNotAMember(() => {
        router.refresh();
      }),
    [router],
  );
  return <WorkspaceSlug value={slug}>{children}</WorkspaceSlug>;
};
