"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { APP_ENTRY_PATH, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { orpc } from "@/orpc/react";

import { refreshAfterRefusal } from "./team-refusals";
import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/*
 * Workspace changes go through the `workspace.*` procedures. Every page names its workspace in
 * its URL, so opening another one is a navigation: to the new one's home after creating it, and
 * to the app's entry (the workspace used last, or making one) after deleting this one.
 */

/**
 * Creates a workspace the person owns, set up with People, Companies and Deals, and opens it.
 * Stays pending until the navigation starts, so the form stays busy.
 */
export const useCreateWorkspace = () => {
  const router = useRouter();
  return useMutation(
    orpc.workspace.create.mutationOptions({
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );
};

/**
 * A rename or delete refused because the viewer's standing changed (they were made a member, say)
 * re-reads the workspace and their role in it, so the page stops offering what they can't do.
 * Focus that drops as the form or the dialog goes moves to the page's heading (`headingRef`).
 */
const refreshWorkspaceAfterRefusal = (queryClient: QueryClient, headingRef: HeadingRef) =>
  refreshAfterRefusal(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() }),
    ]);
    await focusHeadingIfDropped(headingRef);
  });

/**
 * Renames the workspace; the sidebar and the switcher read the new name. Its slug, and so every
 * link to it, stays as it was.
 */
export const useRenameWorkspace = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.rename.mutationOptions({
      onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
      onSuccess: () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() }),
        ]),
    }),
  );
};

/**
 * Deletes the workspace and everything in it, confirmed with its name as the owner typed it
 * (`confirmName`), then opens the app's entry: another of the person's workspaces, or the page
 * that makes one when this was their last.
 */
export const useDeleteWorkspace = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation(
    orpc.workspace.delete.mutationOptions({
      onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );
};
