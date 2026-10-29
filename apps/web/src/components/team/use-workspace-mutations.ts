"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";

import { APP_ENTRY_PATH, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";
import { isRefusal } from "@/orpc/mutation-effects";

import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { settleTeamChange } from "./use-team-mutations";

/*
 * Workspace changes go through the `workspace.*` procedures. Every page names its workspace in
 * its URL, so opening another one is a navigation: to the new one's home after creating it, and
 * to the app's entry (the workspace used last, or making one) after deleting this one. A rename
 * or delete refused because the viewer's standing changed (they were made a member, say) re-reads
 * the workspace and their role in it (its effects), so the page stops offering what they can't
 * do; focus that drops as the form or the dialog goes moves to the page's heading.
 */

/**
 * Creates a workspace the person owns, set up with People, Companies and Deals, and opens it.
 * Stays pending until the navigation starts, so the form stays busy. The form shows a failure
 * next to its button.
 */
export const useCreateWorkspace = () => {
  const router = useRouter();
  return useMutation(
    orpc.workspace.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );
};

/**
 * Renames the workspace; the sidebar and the switcher read the new name. Its slug, and so every
 * link to it, stays as it was. Pending until the page reads the new name, which the form then
 * shows in place of what was typed.
 */
export const useRenameWorkspace = (headingRef: HeadingRef) => {
  const settle = settleTeamChange(headingRef, [orpc.workspace.get.key()]);
  return useMutation(
    orpc.workspace.rename.mutationOptions({
      onSettled: (_answer, error, _input, _onMutateResult, { client }) => settle(error, client),
    }),
  );
};

/**
 * Deletes the workspace and everything in it, confirmed with its name as the owner typed it
 * (`confirmName`), then opens the app's entry: another of the person's workspaces, or the page
 * that makes one when this was their last. The dialog shows a failure itself, but a refusal of
 * the viewer's standing is a toast: the page re-reads their role and stops offering the dialog.
 */
export const useDeleteWorkspace = (headingRef: HeadingRef) => {
  const router = useRouter();
  const settle = settleTeamChange(headingRef);
  return useMutation(
    orpc.workspace.delete.mutationOptions({
      meta: { errorToast: false },
      onError: (error) => {
        if (isRefusal(error)) {
          showError(error);
        }
      },
      onSettled: (_answer, error, _input, _onMutateResult, { client }) => settle(error, client),
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );
};
