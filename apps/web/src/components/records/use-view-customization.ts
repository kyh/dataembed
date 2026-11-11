"use client";

import { useMemo } from "react";
import { useMutation } from "@tanstack/react-query";

import type { View } from "@repo/contract/crm/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { ViewSaveOutcome } from "./use-view-layer";

export interface ViewCustomization {
  mine: readonly string[];
  /** All parts when none are named. */
  reset: (paths?: readonly string[]) => void;
  /** Absent for whoever may not. */
  saveForEveryone?: () => void;
}

/** Each saves the draft first (`flush`); Save for everyone only once it's saved. */
export const useViewCustomization = (
  view: Pick<View, "id" | "mine" | "objectId">,
  flush: () => Promise<ViewSaveOutcome>,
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
    /** Runs `write` once the draft's pending changes settle (`flush` never rejects). */
    const afterFlush = (write: (outcome: ViewSaveOutcome) => void) => {
      const run = async () => {
        write(await flush());
      };
      void run();
    };
    // Reset is a way back from a refused save, so it goes ahead whatever the flush says.
    const reset = (paths?: readonly string[]) =>
      afterFlush(() =>
        update(
          { ...ref, reset: paths ? [...paths] : true },
          { onSuccess: ({ activityIds }) => offerUndo("Back to everyone's", activityIds) },
        ),
      );
    // A refused draft isn't what the view stores: promoting would save what the screen doesn't
    // show. The retry's toast and the Not saved chip say why.
    const saveForEveryone = () =>
      afterFlush((outcome) => {
        if (outcome === "saved") {
          share(
            { ...ref, promote: true },
            { onSuccess: ({ activityIds }) => offerUndo("Saved for everyone", activityIds) },
          );
        }
      });
    return { mine, reset, saveForEveryone: mayShare ? saveForEveryone : undefined };
  }, [flush, id, mayShare, mine, objectId, offerUndo, share, update, workspace]);
};
