"use client";

import { createContext, use, useEffect } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { QueryClientProvider } from "@tanstack/react-query";

import { onNotAMember } from "@/orpc/client";
import { useQueryClientFor } from "@/orpc/react";

const WorkspaceSlug = createContext<string | null>(null);

/**
 * The slug of the workspace the page shows: its URL's first segment, which every link within
 * the workspace starts with (`objectHref(workspace, "deals")`). Only for a workspace's pages.
 */
export const useWorkspaceSlug = () => {
  const slug = use(WorkspaceSlug);
  if (slug === null) {
    throw new Error("useWorkspaceSlug is only for the pages of a workspace.");
  }
  return slug;
};

/**
 * Wraps a workspace's pages: which workspace they show, and that workspace's query client, whose
 * queries and mutations act in it (`orpc`). A call refused because the person is no longer a
 * member of it (removed while the page was open) re-renders the page on the server, which then
 * finds no such workspace for them.
 */
export const WorkspaceProvider = ({ children, slug }: { children: ReactNode; slug: string }) => {
  const router = useRouter();
  const queryClient = useQueryClientFor(slug);
  useEffect(
    () =>
      onNotAMember((workspace) => {
        if (workspace === slug) {
          router.refresh();
        }
      }),
    [router, slug],
  );
  return (
    <WorkspaceSlug value={slug}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WorkspaceSlug>
  );
};
