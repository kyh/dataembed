import type { JsonObject } from "@repo/contract/value/value-schema";
import type { ViewCommonConfig, ViewConfig } from "@repo/contract/view/view-schema";
import { createStore } from "@tanstack/react-store";

import {
  changesOptions,
  commonConfigChanges,
  optionChanges,
  savableConfig,
} from "./view-config.ts";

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

type SaveResult = { kind: "stored"; sent: ViewConfig } | { kind: "failed"; reason: string };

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
  /** Hands the view it is answered with to `stored` as the answer lands, before anything reads again. */
  send: (save: ViewSave) => Promise<void>;
  type: string;
}

/**
 * A change waits out the pause (`waiting`), then one save at a time names only what differs from
 * what the view stores by then (`saving`); a change made meanwhile waits for it, so a refused save's
 * parts go again with the next. A refusal with nothing newer is `failed`: the draft keeps it until
 * a `flush` retries it, the next change carries it, or `discard` drops it. A change elsewhere
 * (`stored`) replaces only the parts it changed; it is held while a change or save is under way, and
 * the last to land stands: a save's own answer for what the page read before it (an older save's echo
 * would pass for a change elsewhere), and what the page read after the answer for the answer, which
 * predates it. `requireSaved` is `flush` for a write that must not run over an unsaved
 * draft: it rejects when the draft stays refused, so a mutation awaiting it in `onMutate` fails.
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
      await send(save);
      result = { kind: "stored", sent: savableConfig(next) };
    } catch (error) {
      result = {
        kind: "failed",
        reason: error instanceof Error ? error.message : "The view couldn't be saved.",
      };
    }

    if (phase.kind !== "saving") {
      return outcomeOf(result);
    }

    const { after, held: landed } = phase;

    if (result.kind === "stored") {
      known = result.sent;
    }

    switch (after) {
      case "save": {
        return await drain(landed, false);
      }

      case "wait": {
        enter({ held: landed, kind: "waiting" });

        return outcomeOf(result);
      }

      case "settle": {
        enter(result.kind === "stored" ? { kind: "saved" } : result);

        if (landed !== null) {
          absorb(landed);
        }

        return outcomeOf(result);
      }

      default: {
        return after satisfies never;
      }
    }
  };

  const settle: (retryRefused: boolean) => Promise<ViewSaveOutcome> = async (retryRefused) => {
    clearTimeout(timer);

    switch (phase.kind) {
      case "saved": {
        return "saved";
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
          return "failed";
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

  const requireSaved = async () => {
    if ((await flush()) === "failed") {
      throw new Error("This view has a change that isn't saved. Retry or discard it first.");
    }
  };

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
    requireSaved,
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
