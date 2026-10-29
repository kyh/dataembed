"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { showError } from "@/lib/show-error";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { client, inWorkspace, orpc } from "@/orpc/react";

import { sanitizeDraft } from "./view-config";
import { createViewSaves } from "./view-saves";

/** Quiet period after the last change before the view is saved. */
const SAVE_DELAY_MS = 600;

/**
 * A view's configuration as the grid edits it. Changes apply at once (the grid and the query
 * read the draft) and are saved to the view after a short pause, and right away when the view
 * is left. Mount it per view (`key={view.id}`): the draft starts from that view's saved config.
 *
 * `config` is the draft as the object's `attributes` (all of them, hidden ones too) now stand,
 * on every render (`sanitizeDraft`): a field deleted, changed upstream or stripped of an option
 * — from the grid, its settings, the copilot or a sync — drops out of the columns, filter and
 * sorts the grid shows, queries with and saves.
 */
export const useViewDraft = (view: View | null, attributes: readonly Attribute[]) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ViewConfig>(() => view?.config ?? emptyViewConfig());
  const config = useMemo(() => sanitizeDraft(draft, attributes), [attributes, draft]);
  // The attributes the latest render saw, for saves that run after it (on a timer, on unmount).
  const attributesRef = useRef(attributes);
  useEffect(() => {
    attributesRef.current = attributes;
  }, [attributes]);
  const pendingRef = useRef<ViewConfig | null>(null);
  // What the view stores when the draft starts (useRef keeps the first value).
  const savedRef = useRef(draft);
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
        onError: showError,
        saved: savedRef.current,
        send: async (savable) => {
          // The raw client, not a mutation hook: this also runs while the grid unmounts.
          await client.views.update(
            { config: savable, object: objectId, view: viewId },
            inWorkspace(workspace),
          );
          void queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() });
        },
      });
    }
    void savesRef.current(sanitizeDraft(pending, attributesRef.current));
  }, [objectId, queryClient, viewId, workspace]);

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
      setDraft((previous) => {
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

  return { config, update };
};
