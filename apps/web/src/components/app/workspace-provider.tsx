"use client";

import { createContext, use, useEffect } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";

import { onNotAMember } from "@/orpc/client";

export const WorkspaceSlug = createContext<string | null>(null);

export const useWorkspaceSlug = () => {
  const slug = use(WorkspaceSlug);
  if (slug === null) {
    throw new Error("useWorkspaceSlug is only for the pages of a workspace.");
  }
  return slug;
};

/** A not-a-member refusal re-renders on the server, which then finds no such workspace. */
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
