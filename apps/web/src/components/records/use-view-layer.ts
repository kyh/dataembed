"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View, ViewConfig, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import {
  changesOptions,
  optionChanges,
  sanitizeDraft,
  savableConfig,
  sharedConfigChanges,
  sharedConfigOf,
} from "./view-config";
import type { ViewTypeOf } from "./view-config";

/** Quiet period after the last change before the view is saved. */
const SAVE_DELAY_MS = 600;

/** The view types this bundle knows, as sanitizing a draft reads them. */
const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

/** What one save sends (`views.update`, which keeps what a patch leaves out). */
export interface ViewSave {
  config?: Partial<ViewSharedConfig>;
  options?: JsonObject;
}

/**
 * What to send for a draft of a view of `type`, given what the view stores: the savable shared
 * parts that changed and the type's options that did, or `null` when the view would store the same
 * thing (an unfinished filter row, a search, a change undone).
 */
export const nextViewSave = (stored: ViewConfig, draft: ViewConfig, type: string) => {
  const savable = savableConfig(draft);
  const config = sharedConfigChanges(stored, savable);
  const options = optionChanges(stored, savable, type);
  if (Object.keys(config).length === 0 && Object.keys(options).length === 0) {
    return null;
  }
  const save: ViewSave = {
    ...(Object.keys(config).length > 0 && { config }),
    ...(Object.keys(options).length > 0 && { options }),
  };
  return save;
};

const asIs = (config: ViewConfig) => config;

interface ViewEditsOptions {
  /** Quiet period after the last change before it is saved. */
  delayMs: number;
  /** What the view stores when editing starts. */
  saved: ViewConfig;
  /** Sends a save, answering what the view stores now; rejects when it isn't saved. */
  send: (save: ViewSave) => Promise<ViewConfig>;
  /** The view's type: the options a draft changes are this type's. */
  type: string;
}

/**
 * A view's config as the page edits it, kept with what the view stores. A change applies at once
 * and is saved after `delayMs`, or on `flush`, one save at a time in the order they were made, each
 * naming only the parts that differ from what the view stores by then. A failed save is forgotten:
 * the next one names its parts again.
 *
 * `stored` hands over the view as the page now reads it. A change made elsewhere (the copilot,
 * another tab, a reset) replaces the parts it changed; the rest of the draft stays, an unfinished
 * filter row included. It waits while a change or a save is under way, and a save's own answer
 * stands for what the page read before it: an older save's echo would pass for a change elsewhere.
 */
export const createViewEdits = ({ delayMs, saved, send, type }: ViewEditsOptions) => {
  let draft = saved;
  let prepare = asIs;
  // What the view stores, as far as this page knows.
  let known = saved;
  // The newest word of what the view stores, until the draft can take it in.
  let stored: ViewConfig | null = null;
  // A change not handed to the queue yet.
  let unsaved = false;
  let saving = 0;
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const show = (next: ViewConfig) => {
    draft = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const takeStored = () => {
    if (stored === null || unsaved || saving > 0) {
      return;
    }
    const now = stored;
    const parts = sharedConfigChanges(known, now);
    const options = changesOptions(known, now, type);
    known = now;
    stored = null;
    if (options || Object.keys(parts).length > 0) {
      show({ ...draft, ...parts, options: options ? now.options : draft.options });
    }
  };

  /** Sends what `next` calls for, if anything; never rejects. */
  const run = async (next: ViewConfig) => {
    const save = nextViewSave(known, next, type);
    if (save === null) {
      return;
    }
    try {
      const answer = await send(save);
      known = savableConfig(next);
      stored = answer;
    } catch {
      // The view keeps what it had; the save's mutation showed why.
    }
  };

  /** Saves what's pending now, resolving once every save has settled. */
  const flush = async () => {
    clearTimeout(timer);
    if (unsaved) {
      unsaved = false;
      saving += 1;
      const next = prepare(draft);
      const before = queue;
      // `run` never rejects, so neither does the queue.
      queue = (async () => {
        await before;
        await run(next);
        saving -= 1;
        takeStored();
      })();
    }
    await queue;
  };

  return {
    /** Applies a change to the draft, saving it after the quiet period. */
    change: (edit: (previous: ViewConfig) => ViewConfig) => {
      unsaved = true;
      show(edit(draft));
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    current: () => draft,
    flush,
    /** Sets what a draft goes through just before it is saved. */
    prepareWith: (preparing: (next: ViewConfig) => ViewConfig) => {
      prepare = preparing;
    },
    /** Takes in the view as the page now reads it. */
    stored: (config: ViewConfig) => {
      stored = config;
      takeStored();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/**
 * A view as the page edits it for the person viewing: the shared parts (the table's columns,
 * filter, sorts, row height) and each view type's options. Changes apply at once (the view and its
 * query read the draft) and are saved to the person's own layer of the view (`views.update`) after
 * a short pause, when the view is left, and when `flush` asks (before the view's type is switched
 * or saved for everyone). Best effort: a change still waiting when the page goes is lost. Mount it
 * per view and type (`key`).
 *
 * `config` is the draft as the object's `attributes` (all of them, hidden ones too) now stand,
 * on every render (`sanitizeDraft`): a field deleted, changed upstream or stripped of an option
 * — from the grid, its settings, the copilot or a sync — drops out of the columns, filter, sorts
 * and options the view shows, queries with and saves.
 */
export const useViewLayer = (view: View, attributes: readonly Attribute[]) => {
  const workspace = useWorkspaceSlug();
  // A mutation, so its invalidations apply: a save resolves once the object's views were read again.
  const { mutateAsync: saveView } = useMutation(orpc.views.update.mutationOptions());
  // oxlint-disable-next-line react/hook-use-state -- made once for the view's life: nothing sets it
  const [store] = useState(() =>
    createViewEdits({
      delayMs: SAVE_DELAY_MS,
      saved: view.config,
      send: async (changes) => {
        const answer = await saveView({
          ...changes,
          object: view.objectId,
          view: view.id,
          workspace,
        });
        return answer.view.config;
      },
      type: view.type,
    }),
  );
  const draft = useSyncExternalStore(store.subscribe, store.current, store.current);
  const config = useMemo(() => sanitizeDraft(draft, attributes, viewTypeOf), [attributes, draft]);

  // The attributes the latest render saw, for saves that run after it (on a timer, on unmount).
  useEffect(() => {
    store.prepareWith((next) => sanitizeDraft(next, attributes, viewTypeOf));
  }, [attributes, store]);

  useEffect(() => {
    store.stored(view.config);
  }, [store, view.config]);

  // Leaving the view (switching tabs, navigating within the app) saves what's pending.
  useEffect(
    () => () => {
      void store.flush();
    },
    [store],
  );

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
