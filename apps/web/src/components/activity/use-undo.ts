"use client";

import { toast } from "@repo/ui/components/sonner";
import { useMutation } from "@tanstack/react-query";
import { useCallback } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

export const toastUndo = (
  message: string,
  activityIds: readonly string[],
  undo: (ids: string[]) => void,
) => {
  if (activityIds.length > 0) {
    toast.success(message, {
      action: {
        label: "Undo",
        onClick: () => {
          undo([...activityIds]);
        },
      },
    });
  }
};

/**
 * `offerUndo(message, activityIds, onUndone?)`: toasts a write's success with Undo, which undoes
 * every entry the write logged in one call (`activity.undo`, all or none), then calls `onUndone`
 * once the reads it changed are in. A write that logged nothing toasts nothing. A refused undo is
 * the mutation's own error toast: CONFLICT names what changed since.
 */
export const useUndo = () => {
  const workspace = useWorkspaceSlug();

  const { mutate } = useMutation(
    orpc.activity.undo.mutationOptions({ onSuccess: () => toast.success("Undone") }),
  );

  return useCallback(
    (message: string, activityIds: readonly string[], onUndone?: () => void) => {
      toastUndo(message, activityIds, (ids) => {
        mutate({ activityIds: ids, workspace }, { onSuccess: () => onUndone?.() });
      });
    },
    [mutate, workspace],
  );
};
