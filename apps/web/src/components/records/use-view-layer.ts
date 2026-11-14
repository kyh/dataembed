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

/**
 * Where the draft stands against what the view stores. `pending`: a change waits out the pause or
 * its save is in flight. `failed`: the view refused the last save; the draft keeps it, and only a
 * `flush` (Retry), the next change or `discard` sends or drops it. `retrying`: a `flush` is sending
 * a refused save again.
 */
export type ViewSaveStatus =
  | { kind: "saved" }
  | { kind: "pending" }
  | { kind: "failed"; reason: string }
  | { kind: "retrying" };

export type ViewSaveOutcome = "failed" | "saved";

/**
 * `held` is the page's read of the view, kept until no change or save is under way. `after` is what
 * follows the save in flight: nothing newer, a newer change on its timer, or a flush asked for.
 */
type Phase =
  | { kind: "saved" }
  | { held: ViewConfig | null; kind: "waiting" }
  | {
      after: "save" | "settle" | "wait";
      held: ViewConfig | null;
      kind: "saving";
      retrying: boolean;
    }
  | { kind: "failed"; reason: string };

type SaveResult =
  | { answer: ViewConfig; kind: "stored"; sent: ViewConfig }
  | { kind: "failed"; reason: string };

const SAVED: ViewSaveStatus = { kind: "saved" };
const PENDING: ViewSaveStatus = { kind: "pending" };
const RETRYING: ViewSaveStatus = { kind: "retrying" };

const asIs = (config: ViewConfig) => config;

const statusOf = (phase: Phase): ViewSaveStatus => {
  switch (phase.kind) {
    case "saved": {
      return SAVED;
    }
    case "waiting": {
      return PENDING;
    }
    case "saving": {
      return phase.retrying ? RETRYING : PENDING;
    }
    case "failed": {
      return { kind: "failed", reason: phase.reason };
    }
    default: {
      return phase satisfies never;
    }
  }
};

const outcomeOf = (result: SaveResult): ViewSaveOutcome =>
  result.kind === "stored" ? "saved" : "failed";

interface ViewEditsOptions {
  delayMs: number;
  saved: ViewConfig;
  send: (save: ViewSave) => Promise<ViewConfig>;
  type: string;
}

/**
 * A change waits out the pause (`waiting`), then one save at a time names only what differs from
 * what the view stores by then (`saving`); a change made meanwhile waits for it, so a refused save's
 * parts go again with the next. A refusal with nothing newer is `failed`: the draft keeps it until
 * a `flush` retries it, the next change carries it, or `discard` drops it. A change elsewhere
 * (`stored`) replaces only the parts it changed; it is held while a change or save is under way, and
 * a save's own answer stands for what the page read before it: an older save's echo would pass for
 * a change elsewhere.
 */
export const createViewEdits = ({ delayMs, saved, send, type }: ViewEditsOptions) => {
  let draft = saved;
  let known = saved;
  let prepare = asIs;
  let phase: Phase = { kind: "saved" };
  let status: ViewSaveStatus = SAVED;
  let draining: Promise<ViewSaveOutcome> = Promise.resolve("saved");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const show = (next: ViewConfig) => {
    draft = next;
    notify();
  };

  const enter = (next: Phase) => {
    phase = next;
    const shown = statusOf(next);
    if (shown.kind !== status.kind || shown.kind === "failed") {
      status = shown;
      notify();
    }
  };

  /** Takes what changed since `known` into the draft, which keeps the rest. */
  const absorb = (now: ViewConfig) => {
    const parts = sharedConfigChanges(known, now);
    const options = changesOptions(known, now, type);
    known = now;
    if (options || Object.keys(parts).length > 0) {
      show({ ...draft, ...parts, options: options ? now.options : draft.options });
    }
    if (phase.kind === "failed" && nextViewSave(known, prepare(draft), type) === null) {
      enter({ kind: "saved" });
    }
  };

  /** Sends what the draft hasn't saved, again for a flush asked for meanwhile, then settles. */
  const drain = async (held: ViewConfig | null, retrying: boolean): Promise<ViewSaveOutcome> => {
    const next = prepare(draft);
    const save = nextViewSave(known, next, type);
    if (save === null) {
      enter({ kind: "saved" });
      if (held !== null) {
        absorb(held);
      }
      return "saved";
    }
    enter({ after: "settle", held, kind: "saving", retrying });
    let result: SaveResult;
    try {
      result = { answer: await send(save), kind: "stored", sent: savableConfig(next) };
    } catch (error) {
      result = {
        kind: "failed",
        reason: error instanceof Error ? error.message : "The view couldn't be saved.",
      };
    }
    // Only this save leaves "saving"; the check narrows `phase` again after the await.
    if (phase.kind !== "saving") {
      return outcomeOf(result);
    }
    let echo = phase.held;
    if (result.kind === "stored") {
      known = result.sent;
      echo = result.answer;
    }
    switch (phase.after) {
      case "save": {
        return drain(echo, false);
      }
      case "wait": {
        enter({ held: echo, kind: "waiting" });
        return outcomeOf(result);
      }
      case "settle": {
        enter(result.kind === "stored" ? { kind: "saved" } : result);
        if (echo !== null) {
          absorb(echo);
        }
        return outcomeOf(result);
      }
      default: {
        return phase.after satisfies never;
      }
    }
  };

  /** A refusal goes again only when `retryRefused`: leaving doesn't repeat one already shown. */
  const settle = (retryRefused: boolean): Promise<ViewSaveOutcome> => {
    clearTimeout(timer);
    switch (phase.kind) {
      case "saved": {
        return Promise.resolve("saved");
      }
      case "waiting": {
        draining = drain(phase.held, false);
        return draining;
      }
      case "saving": {
        if (phase.after === "wait") {
          enter({ ...phase, after: "save" });
        }
        return draining;
      }
      case "failed": {
        if (!retryRefused) {
          return Promise.resolve("failed");
        }
        draining = drain(null, true);
        return draining;
      }
      default: {
        return phase satisfies never;
      }
    }
  };

  const flush = () => settle(true);

  return {
    change: (edit: (previous: ViewConfig) => ViewConfig) => {
      show(edit(draft));
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
      if (phase.kind === "saved" || phase.kind === "failed") {
        enter({ held: null, kind: "waiting" });
      } else if (phase.kind === "saving" && phase.after === "settle") {
        enter({ ...phase, after: "wait" });
      }
    },
    current: () => draft,
    /** Only a refused save is dropped: anything else is still on its way. */
    discard: () => {
      if (phase.kind === "failed") {
        show(known);
        enter({ kind: "saved" });
      }
    },
    flush,
    leave: () => {
      void settle(false);
    },
    prepareWith: (preparing: (next: ViewConfig) => ViewConfig) => {
      prepare = preparing;
    },
    status: () => status,
    stored: (config: ViewConfig) => {
      if (phase.kind === "waiting" || phase.kind === "saving") {
        phase = { ...phase, held: config };
      } else {
        absorb(config);
      }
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
 * Saves to the viewer's own layer after a pause, on leaving, and on `flush`. A refused save shows
 * as `saveStatus` failed until Retry (`flush`), the next change or `discard`; leaving sends what
 * waits and drops a refusal, best effort. Mount per view and type (`key`). `config` is sanitized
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
  const saveStatus = useSyncExternalStore(store.subscribe, store.status, store.status);
  const config = useMemo(() => sanitizeDraft(draft, attributes, viewTypeOf), [attributes, draft]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the fields the latest render saw into the save store, for saves that run after it (on a timer, on unmount); goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.prepareWith((next) => sanitizeDraft(next, attributes, viewTypeOf));
  }, [attributes, store]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the stored view into the save store, which takes a change made elsewhere into the draft; goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.stored(view.config);
  }, [store, view.config]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the save store's timer and the save it holds back: leaving the view (switching tabs, navigating within the app) sends what's pending, which only a cleanup sees
  useEffect(() => store.leave, [store]);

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

  return { config, discard: store.discard, flush: store.flush, saveStatus, setOptions, update };
};
