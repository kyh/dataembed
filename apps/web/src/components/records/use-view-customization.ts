"use client";

import { useMemo } from "react";
import { useMutation } from "@tanstack/react-query";

import type { View } from "@repo/contract/crm/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

export interface ViewCustomization {
  mine: readonly string[];
  /** All parts when none are named. */
  reset: (paths?: readonly string[]) => void;
  /** Absent for whoever may not. */
  saveForEveryone?: () => void;
}

/** Each saves the draft's pending changes first (`flush`). */
export const useViewCustomization = (
  view: Pick<View, "id" | "mine" | "objectId">,
  flush: () => Promise<void>,
): ViewCustomization => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayShare = useMayCall(["views", "saveForEveryone"]);
  const { mutate: update } = useMutation(orpc.views.update.mutationOptions());
  const { mutate: share } = useMutation(orpc.views.saveForEveryone.mutationOptions());
  const { id, mine, objectId } = view;

  // Kept while the view and the viewer's rights stay: the grid's column menu depends on it.
  return useMemo(() => {
    const ref = { object: objectId, view: id, workspace };
    /** Runs `write` once the draft's pending changes are saved (`flush` never rejects). */
    const afterFlush = (write: () => void) => {
      const run = async () => {
        await flush();
        write();
      };
      void run();
    };
    const reset = (paths?: readonly string[]) =>
      afterFlush(() =>
        update(
          { ...ref, reset: paths ? [...paths] : true },
          { onSuccess: ({ activityIds }) => offerUndo("Back to everyone's", activityIds) },
        ),
      );
    const saveForEveryone = () =>
      afterFlush(() =>
        share(
          { ...ref, promote: true },
          { onSuccess: ({ activityIds }) => offerUndo("Saved for everyone", activityIds) },
        ),
      );
    return { mine, reset, saveForEveryone: mayShare ? saveForEveryone : undefined };
  }, [flush, id, mayShare, mine, objectId, offerUndo, share, update, workspace]);
};
