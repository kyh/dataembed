"use client";

import type { View } from "@repo/contract/view/view-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import type { ViewSaveOutcome } from "./view-edits.ts";

export interface ViewCustomization {
  mine: readonly string[];
  /** A reset or a save for everyone is on its way. */
  pending: boolean;
  /** All parts when none are named. */
  reset: (paths?: readonly string[]) => void;
  /** Absent for whoever may not. */
  saveForEveryone?: () => void;
}

/** Each saves the draft first (`flush`); Save for everyone only once it's saved. */
export const useViewCustomization = (
  view: Pick<View, "id" | "mine" | "objectId">,
  flush: () => Promise<ViewSaveOutcome>,
) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayShare = useMayCall(["views", "saveForEveryone"]);
  const { isPending: resetting, mutate: update } = useMutation(orpc.views.update.mutationOptions());

  const { isPending: sharing, mutate: share } = useMutation(
    orpc.views.saveForEveryone.mutationOptions(),
  );

  const [asked, setAsked] = useState(false);
  const { id, mine, objectId } = view;

  const writes = useMemo(() => {
    const ref = { object: objectId, view: id, workspace };

    const afterFlush = (write: (outcome: ViewSaveOutcome) => void) => {
      const run = async () => {
        setAsked(true);
        const outcome = await flush();
        write(outcome);
        setAsked(false);
      };

      void run();
    };

    const reset = (paths?: readonly string[]) => {
      afterFlush(() => {
        update(
          { ...ref, reset: paths ? [...paths] : true },
          {
            onSuccess: ({ activityIds }) => {
              offerUndo("Back to everyone's", activityIds);
            },
          },
        );
      });
    };

    const saveForEveryone = () => {
      afterFlush((outcome) => {
        if (outcome === "saved") {
          share(
            { ...ref, promote: true },
            {
              onSuccess: ({ activityIds }) => {
                offerUndo("Saved for everyone", activityIds);
              },
            },
          );
        }
      });
    };

    return { reset, saveForEveryone: mayShare ? saveForEveryone : undefined };
  }, [flush, id, mayShare, objectId, offerUndo, share, update, workspace]);

  const pending = asked || resetting || sharing;

  return useMemo(() => ({ ...writes, mine, pending }), [mine, pending, writes]);
};
