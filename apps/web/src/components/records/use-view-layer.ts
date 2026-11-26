"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { View, ViewCommonConfig, ViewConfig } from "@repo/contract/view/view-schema";
import { commonConfigOf } from "@repo/contract/view/view-schema";
import { useMutation } from "@tanstack/react-query";
import { createStore, useSelector } from "@tanstack/react-store";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugin-host/registry";

import {
  changesOptions,
  commonConfigChanges,
  optionChanges,
  sanitizeDraft,
  savableConfig,
} from "./view-config";
import type { ViewTypeOf } from "./view-config";

const SAVE_DELAY_MS = 600;

const viewTypeOf: ViewTypeOf = (type) => appRegistry.viewType(type)?.spec;

export interface ViewSave {
  config?: Partial<ViewCommonConfig>;
  options?: JsonObject;
}

/** `null` when the view would store the same thing (an unfinished filter row, a change undone). */
export const nextViewSave = (stored: ViewConfig, draft: ViewConfig, type: string) => {
  const savable = savableConfig(draft);
  const config = commonConfigChanges(stored, savable);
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

const statusOf = (phase: Phase) => {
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
      return { kind: "failed", reason: phase.reason } satisfies ViewSaveStatus;
    }

    default: {
      return phase satisfies never;
    }
  }
};

const outcomeOf = (result: SaveResult) =>
  (result.kind === "stored" ? "saved" : "failed") satisfies ViewSaveOutcome;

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
  const state = createStore<{ draft: ViewConfig; status: ViewSaveStatus }>({
    draft: saved,
    status: SAVED,
  });

  let known = saved;
  let prepare = asIs;
  let phase: Phase = { kind: "saved" };
  let draining: Promise<ViewSaveOutcome> = Promise.resolve("saved");
  let timer: ReturnType<typeof setTimeout> | undefined;

  const draft = () => state.get().draft;

  const show = (next: ViewConfig) => {
    state.setState((current) => ({ ...current, draft: next }));
  };

  const enter = (next: Phase) => {
    phase = next;
    const shown = statusOf(next);

    if (shown.kind !== state.get().status.kind || shown.kind === "failed") {
      state.setState((current) => ({ ...current, status: shown }));
    }
  };

  const absorb = (now: ViewConfig) => {
    const parts = commonConfigChanges(known, now);
    const options = changesOptions(known, now, type);
    known = now;

    if (options || Object.keys(parts).length > 0) {
      show({ ...draft(), ...parts, options: options ? now.options : draft().options });
    }

    if (phase.kind === "failed" && nextViewSave(known, prepare(draft()), type) === null) {
      enter({ kind: "saved" });
    }
  };

  const drain = async (held: ViewConfig | null, retrying: boolean) => {
    const next = prepare(draft());
    const save = nextViewSave(known, next, type);

    if (save === null) {
      enter({ kind: "saved" });

      if (held !== null) {
        absorb(held);
      }

      return "saved" satisfies ViewSaveOutcome;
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
        return await drain(echo, false);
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

  const settle: (retryRefused: boolean) => Promise<ViewSaveOutcome> = async (
    retryRefused: boolean,
  ) => {
    clearTimeout(timer);

    switch (phase.kind) {
      case "saved": {
        return await Promise.resolve("saved");
      }

      case "waiting": {
        draining = drain(phase.held, false);

        return await draining;
      }

      case "saving": {
        if (phase.after === "wait") {
          enter({ ...phase, after: "save" });
        }

        return await draining;
      }

      case "failed": {
        if (!retryRefused) {
          return await Promise.resolve("failed");
        }

        draining = drain(null, true);

        return await draining;
      }

      default: {
        return phase satisfies never;
      }
    }
  };

  const flush = async () => await settle(true);

  return {
    change: (edit: (previous: ViewConfig) => ViewConfig) => {
      show(edit(draft()));
      clearTimeout(timer);
      timer = setTimeout(() => {
        void flush();
      }, delayMs);

      if (phase.kind === "saved" || phase.kind === "failed") {
        enter({ held: null, kind: "waiting" });
      } else if (phase.kind === "saving" && phase.after === "settle") {
        enter({ ...phase, after: "wait" });
      }
    },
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
    state,
    stored: (config: ViewConfig) => {
      if (phase.kind === "waiting" || phase.kind === "saving") {
        phase = { ...phase, held: config };
      } else {
        absorb(config);
      }
    },
  };
};

/**
 * Saves to the viewer's own layer after a pause, on leaving, and on `flush`. A refused save shows
 * as `saveStatus` failed until Retry (`flush`), the next change or `discard`; leaving sends what
 * waits and drops a refusal, best effort. Mount per view and type (`key`). `config` is sanitized
 * against `fields` on every render, so a field deleted or changed anywhere drops out of it.
 */
export const useViewLayer = (view: View, fields: readonly Field[]) => {
  const workspace = useWorkspaceSlug();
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

  const draft = useSelector(store.state, (state) => state.draft);
  const saveStatus = useSelector(store.state, (state) => state.status);
  const config = useMemo(() => sanitizeDraft(draft, fields, viewTypeOf), [fields, draft]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the fields the latest render saw into the save store, for saves that run after it (on a timer, on unmount); goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.prepareWith((next) => sanitizeDraft(next, fields, viewTypeOf));
  }, [fields, store]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the stored view into the save store, which takes a change made elsewhere into the draft; goes when the view layer becomes an overlay of pending writes
  useEffect(() => {
    store.stored(view.config);
  }, [store, view.config]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the save store's timer and the save it holds back: leaving the view (switching tabs, navigating within the app) sends what's pending, which only a cleanup sees
  useEffect(() => store.leave, [store]);

  const update = useCallback(
    (edit: (previous: ViewCommonConfig) => ViewCommonConfig) => {
      store.change((previous) => ({
        ...edit(commonConfigOf(previous)),
        options: previous.options,
      }));
    },
    [store],
  );

  const setOptions = useCallback(
    (optionsType: string, options: JsonObject) => {
      store.change((previous) => ({
        ...previous,
        options: { ...previous.options, [optionsType]: options },
      }));
    },
    [store],
  );

  return { config, discard: store.discard, flush: store.flush, saveStatus, setOptions, update };
};
