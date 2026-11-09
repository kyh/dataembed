"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";

import { APP_ENTRY_PATH, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { isRefusal, showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { settleTeamChange } from "./use-team-mutations";

/** Pending until the navigation starts, so the form stays busy. */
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

/** The slug, and so every link, stays as it was. */
export const useRenameWorkspace = (headingRef: HeadingRef) => {
  const settle = settleTeamChange(headingRef);
  return useMutation(
    orpc.workspace.rename.mutationOptions({
      onSettled: (_answer, error) => settle(error),
    }),
  );
};

/**
 * The dialog shows a failure itself, but a refusal of the viewer's standing is a toast: the page
 * re-reads their role and stops offering the dialog.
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
      onSettled: (_answer, error) => settle(error),
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );
};
