"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { client, orpc } from "@/orpc/react";

import { changesSavedView, savableConfig, withoutAttribute } from "./view-config";

/** Quiet period after the last change before the view is saved. */
const SAVE_DELAY_MS = 600;

/**
 * A view's configuration as the grid edits it. Changes apply at once (the grid and the query
 * read the draft) and are saved to the view after a short pause, and right away when the view
 * is left. Mount it per view (`key={view.id}`): the draft starts from that view's saved config.
 */
export const useViewDraft = (view: View | null) => {
  const queryClient = useQueryClient();
  const [config, setConfig] = useState<ViewConfig>(() => view?.config ?? emptyViewConfig());
  const pendingRef = useRef<ViewConfig | null>(null);
  // What the view holds on the server: the draft starts from it (useRef keeps the first value).
  // A change that comes back to it — a filter row added before a field is picked, then dropped —
  // saves nothing.
  const savedRef = useRef(config);
  const viewId = view?.id ?? null;

  const persist = useCallback(async () => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending || !viewId) {
      return;
    }
    if (!changesSavedView(savedRef.current, pending)) {
      return;
    }
    const savable = savableConfig(pending);
    try {
      // The raw client, not a mutation hook: this also runs while the grid unmounts.
      await client.views.update({ config: savable, id: viewId });
      savedRef.current = savable;
      await queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save the view.");
    }
  }, [queryClient, viewId]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Leaving the view (switching tabs, navigating away) saves what's pending immediately.
  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      persist();
    },
    [persist],
  );

  const update = useCallback(
    (change: (previous: ViewConfig) => ViewConfig) => {
      setConfig((previous) => {
        const next = change(previous);
        pendingRef.current = next;
        return next;
      });
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(persist, SAVE_DELAY_MS);
    },
    [persist],
  );

  /** A field was deleted: the draft stops filtering, sorting and laying out by it. */
  const pruneAttribute = useCallback(
    (attributeId: string) => update((previous) => withoutAttribute(previous, attributeId)),
    [update],
  );

  return { config, pruneAttribute, update };
};
