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

const SAVE_DELAY_MS = 600;

const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

export interface ViewSave {
  config?: Partial<ViewSharedConfig>;
  options?: JsonObject;
}

/** `null` when the view would store the same thing (an unfinished filter row, a change undone). */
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
  delayMs: number;
  saved: ViewConfig;
  send: (save: ViewSave) => Promise<ViewConfig>;
  type: string;
}

/**
 * Saves run one at a time, each naming only what differs from what the view stores by then, so a
 * failed save's parts go again with the next. A change elsewhere (`stored`) replaces only the parts
 * it changed; it waits while a change or save is under way, and a save's own answer stands for what
 * the page read before it: an older save's echo would pass for a change elsewhere.
 */
export const createViewEdits = ({ delayMs, saved, send, type }: ViewEditsOptions) => {
  let draft = saved;
  let prepare = asIs;
  let known = saved;
  // Held until the draft can take it in.
  let stored: ViewConfig | null = null;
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
    change: (edit: (previous: ViewConfig) => ViewConfig) => {
      unsaved = true;
      show(edit(draft));
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    current: () => draft,
    flush,
    prepareWith: (preparing: (next: ViewConfig) => ViewConfig) => {
      prepare = preparing;
    },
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
 * Saves to the viewer's own layer after a pause, on leaving, and on `flush`. Best effort: a change
 * still waiting when the page goes is lost. Mount per view and type (`key`). `config` is sanitized
 * against `attributes` on every render, so a field deleted or changed anywhere drops out of it.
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

  const update = useCallback(
    (edit: (previous: ViewSharedConfig) => ViewSharedConfig) =>
      store.change((previous) => ({
        ...edit(sharedConfigOf(previous)),
        options: previous.options,
      })),
    [store],
  );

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
