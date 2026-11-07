"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";
import { onPageExit } from "@repo/ui/hooks/use-page-exit";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { sanitizeDraft, sharedConfigOf } from "./view-config";
import type { ViewTypeOf } from "./view-config";
import { createViewDraft } from "./view-draft";
import type { ViewSave } from "./view-draft";

/** Quiet period after the last change before the view is saved. */
const SAVE_DELAY_MS = 600;

/** The view types this bundle knows, as sanitizing a draft reads them. */
const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

/**
 * A view's configuration as the page edits it: the shared parts (the table's columns, filter,
 * sorts, row height) and each view type's options. Changes apply at once (the view and its query
 * read the draft) and are saved after a short pause, right away when the view is left (in their
 * turn) or the page may be going (past it), and when `flush` asks (before the view's type is
 * switched). The draft follows `view.config` where it changes elsewhere (`createViewDraft`). Mount
 * it per view and type (`key`).
 *
 * `config` is the draft as the object's `attributes` (all of them, hidden ones too) now stand,
 * on every render (`sanitizeDraft`): a field deleted, changed upstream or stripped of an option
 * — from the grid, its settings, the copilot or a sync — drops out of the columns, filter, sorts
 * and options the view shows, queries with and saves.
 */
export const useViewDraft = (view: View, attributes: readonly Attribute[]) => {
  // Mutations, so their effects apply (the saved view goes into the cached schema). Their
  // `mutateAsync` still sends after the view unmounts, as leaving it below does. `leave` counts on
  // the routine saves dying with the page (`createViewDraft`).
  const { mutateAsync: saveView } = useMutation(
    orpc.views.update.mutationOptions({ context: { diesWithPage: true } }),
  );
  const { mutateAsync: saveViewLeaving } = useMutation(orpc.views.update.mutationOptions());
  // oxlint-disable-next-line react/hook-use-state -- made once for the view's life: nothing sets it
  const [store] = useState(() => {
    const sentWith = (save: typeof saveView) => async (changes: ViewSave) => {
      const answer = await save({ ...changes, object: view.objectId, view: view.id });
      return answer.view.config;
    };
    return createViewDraft({
      delayMs: SAVE_DELAY_MS,
      saved: view.config,
      send: sentWith(saveView),
      sendLeaving: sentWith(saveViewLeaving),
      type: view.type,
    });
  });
  const draft = useSyncExternalStore(store.subscribe, store.current, store.current);
  const config = useMemo(() => sanitizeDraft(draft, attributes, viewTypeOf), [attributes, draft]);

  // The attributes the latest render saw, for saves that run after it (on a timer, on unmount).
  useEffect(() => {
    store.prepareWith((next) => sanitizeDraft(next, attributes, viewTypeOf));
  }, [attributes, store]);

  useEffect(() => {
    store.stored(view.config);
  }, [store, view.config]);

  // Leaving the view (switching tabs, navigating away) isn't leaving the page: what's pending goes
  // now, in its turn, as nothing cancels a slow save that a newer one would overtake. The page can
  // still go before that turn comes, so it is heard for as long as the draft holds anything, past
  // the view's own life.
  useEffect(() => {
    const stopHearing = onPageExit(store.leave);
    const saveAll = async () => {
      await store.flush();
      if (!store.pending()) {
        stopHearing();
      }
    };
    return () => {
      void saveAll();
    };
  }, [store]);

  /** Changes the parts every view type shares. */
  const update = useCallback(
    (edit: (previous: ViewSharedConfig) => ViewSharedConfig) =>
      store.change((previous) => ({
        ...edit(sharedConfigOf(previous)),
        options: previous.options,
      })),
    [store],
  );

  /** Replaces one view type's options. */
  const setOptions = useCallback(
    (optionsType: string, options: JsonObject) =>
      store.change((previous) => ({
        ...previous,
        options: { ...previous.options, [optionsType]: options },
      })),
    [store],
  );

  return { config, flush: store.flush, setOptions, update };
};
