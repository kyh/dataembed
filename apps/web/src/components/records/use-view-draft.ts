"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View, ViewConfig, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { sanitizeDraft, sharedConfigOf } from "./view-config";
import type { ViewTypeOf } from "./view-config";
import { createViewSaves } from "./view-saves";

/** Quiet period after the last change before the view is saved. */
const SAVE_DELAY_MS = 600;

/** The view types this bundle knows, as sanitizing a draft reads them. */
const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

/**
 * A view's configuration as the page edits it: the shared parts (the table's columns, filter,
 * sorts, row height) and each view type's options. Changes apply at once (the view and its query
 * read the draft) and are saved after a short pause, right away when the view is left, and when
 * `flush` asks (before the view's type is switched). Mount it per view (`key={view.id}`): the
 * draft starts from that view's saved config.
 *
 * `config` is the draft as the object's `attributes` (all of them, hidden ones too) now stand,
 * on every render (`sanitizeDraft`): a field deleted, changed upstream or stripped of an option
 * — from the grid, its settings, the copilot or a sync — drops out of the columns, filter, sorts
 * and options the view shows, queries with and saves.
 */
export const useViewDraft = (view: View | null, attributes: readonly Attribute[]) => {
  // A mutation, so its effects apply (the saved view goes into the cached schema). Its
  // `mutateAsync` still sends after the view unmounts, as the flush below does.
  const { mutateAsync: saveView } = useMutation(orpc.views.update.mutationOptions());
  const [draft, setDraft] = useState<ViewConfig>(() => view?.config ?? emptyViewConfig());
  const config = useMemo(() => sanitizeDraft(draft, attributes, viewTypeOf), [attributes, draft]);
  // The attributes the latest render saw, for saves that run after it (on a timer, on unmount).
  const attributesRef = useRef(attributes);
  useEffect(() => {
    attributesRef.current = attributes;
  }, [attributes]);
  // The draft as of the last change: `change` is its only writer, so this is always current.
  const draftRef = useRef(draft);
  const pendingRef = useRef<ViewConfig | null>(null);
  // What the view stores when the draft starts (useRef keeps the first value).
  const savedRef = useRef(draft);
  // The view's save queue, made on the first save: saves go out one at a time, each compared with
  // the one sent before it — so a change that comes back to what the view stores (a filter row
  // added before a field is picked, then dropped) saves nothing.
  const savesRef = useRef<((draft: ViewConfig) => Promise<void>) | null>(null);
  // Settles once every save queued so far has.
  const queuedRef = useRef<Promise<void>>(Promise.resolve());
  const viewId = view?.id ?? null;
  const objectId = view?.objectId ?? null;
  const type = view?.type ?? null;

  // Queues what's pending without waiting for it: the unmount flush can't wait either.
  const persist = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending || !viewId || !objectId || !type) {
      return queuedRef.current;
    }
    if (savesRef.current === null) {
      savesRef.current = createViewSaves({
        saved: savedRef.current,
        send: async (save) => {
          await saveView({ ...save, object: objectId, view: viewId });
        },
        type,
      });
    }
    queuedRef.current = savesRef.current(sanitizeDraft(pending, attributesRef.current, viewTypeOf));
    return queuedRef.current;
  }, [objectId, saveView, type, viewId]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Leaving the view (switching tabs, navigating away) saves what's pending immediately.
  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      void persist();
    },
    [persist],
  );

  const change = useCallback(
    (edit: (previous: ViewConfig) => ViewConfig) => {
      const changed = edit(draftRef.current);
      draftRef.current = changed;
      pendingRef.current = changed;
      setDraft(changed);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(persist, SAVE_DELAY_MS);
    },
    [persist],
  );

  /** Changes the parts every view type shares. */
  const update = useCallback(
    (edit: (previous: ViewSharedConfig) => ViewSharedConfig) =>
      change((previous) => ({ ...edit(sharedConfigOf(previous)), options: previous.options })),
    [change],
  );

  /** Replaces one view type's options. */
  const setOptions = useCallback(
    (optionsType: string, options: JsonObject) =>
      change((previous) => ({
        ...previous,
        options: { ...previous.options, [optionsType]: options },
      })),
    [change],
  );

  /** Saves what's pending now, resolving once every save so far has settled. */
  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    return persist();
  }, [persist]);

  return { config, flush, setOptions, update };
};
