"use client";

import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

/**
 * The toast offering a write's undo: its message, with an Undo action handing every entry the
 * write logged to `undo`; null when it logged nothing, so there is nothing to offer.
 */
export const undoToast = (
  message: string,
  activityIds: readonly string[],
  undo: (ids: string[]) => void,
) =>
  activityIds.length === 0
    ? null
    : { action: { label: "Undo", onClick: () => undo([...activityIds]) }, message };

/**
 * `offerUndo(message, activityIds)`: toasts a write's success with Undo, which undoes every entry
 * the write logged in one call (`activity.undo`, all or none). A write that logged nothing toasts
 * nothing. A refused undo is the mutation's own error toast: CONFLICT names what changed since.
 */
export const useUndo = () => {
  const workspace = useWorkspaceSlug();
  const { mutate } = useMutation(
    orpc.activity.undo.mutationOptions({ onSuccess: () => toast.success("Undone") }),
  );
  return useCallback(
    (message: string, activityIds: readonly string[]) => {
      const offer = undoToast(message, activityIds, (ids) =>
        mutate({ activityIds: ids, workspace }),
      );
      if (offer) {
        toast.success(offer.message, { action: offer.action });
      }
    },
    [mutate, workspace],
  );
};
