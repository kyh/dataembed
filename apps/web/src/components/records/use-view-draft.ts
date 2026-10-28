"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { showError } from "@/lib/show-error";
import { client, orpc } from "@/orpc/react";

import { withoutAttribute } from "./view-config";
import { createViewSaves } from "./view-saves";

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
  // What the view stores when the draft starts (useRef keeps the first value).
  const savedRef = useRef(config);
  // The view's save queue, made on the first save: saves go out one at a time, each compared with
  // the one sent before it — so a change that comes back to what the view stores (a filter row
  // added before a field is picked, then dropped) saves nothing.
  const savesRef = useRef<((draft: ViewConfig) => Promise<void>) | null>(null);
  const viewId = view?.id ?? null;
  const objectId = view?.objectId ?? null;

  // Queues what's pending without waiting for it: the unmount flush can't wait either.
  const persist = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending || !viewId || !objectId) {
      return;
    }
    if (savesRef.current === null) {
      savesRef.current = createViewSaves({
        onError: (error) => showError(error),
        saved: savedRef.current,
        send: async (savable) => {
          // The raw client, not a mutation hook: this also runs while the grid unmounts.
          await client.views.update({ config: savable, object: objectId, view: viewId });
          void queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() });
        },
      });
    }
    void savesRef.current(pending);
  }, [objectId, queryClient, viewId]);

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
