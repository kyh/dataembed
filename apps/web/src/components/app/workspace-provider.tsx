"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { onNotAMember } from "#/orpc/client.ts";

import { WorkspaceSlug } from "./workspace-slug.ts";

/** A not-a-member refusal re-renders on the server, which then finds no such workspace. */
export const WorkspaceProvider = ({ children, slug }: { children: ReactNode; slug: string }) => {
  const router = useRouter();
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the oRPC client's not-a-member listener (`onNotAMember`), while a workspace's pages are mounted
  useEffect(
    () =>
      onNotAMember(() => {
        router.refresh();
      }),
    [router],
  );

  return <WorkspaceSlug value={slug}>{children}</WorkspaceSlug>;
};
