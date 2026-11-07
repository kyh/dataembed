import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ViewConfig, ViewSharedConfig } from "@repo/contract/crm/view-schema";

import { changesOptions, optionChanges, savableConfig, sharedConfigChanges } from "./view-config";

/**
 * What one save sends (`views.update`, which keeps what a patch leaves out): only the parts that
 * changed, so a save can't put back a part someone else changed since this tab read it.
 */
export interface ViewSave {
  config?: Partial<ViewSharedConfig>;
  options?: JsonObject;
}

/**
 * What to send for a draft of a view of `type`, given the config last sent for the view: the
 * savable shared parts that changed and the type's options that did, or `null` when the view
 * would store the same thing (an unfinished filter row, a search, a change undone). `mayStore` is
 * what else the view may hold by the time this save lands, as saves on their way land in any order
 * or don't: the parts that differ from any of those are named too, so the view ends on the draft.
 */
export const nextViewSave = (
  lastSent: ViewConfig,
  draft: ViewConfig,
  type: string,
  mayStore: readonly ViewConfig[] = [],
): ViewSave | null => {
  const savable = savableConfig(draft);
  const config = sharedConfigChanges(lastSent, savable);
  const options = optionChanges(lastSent, savable, type);
  if (Object.keys(config).length === 0 && Object.keys(options).length === 0) {
    return null;
  }
  for (const other of mayStore) {
    Object.assign(config, sharedConfigChanges(other, savable));
    Object.assign(options, optionChanges(other, savable, type));
  }
  return {
    ...(Object.keys(config).length > 0 && { config }),
    ...(Object.keys(options).length > 0 && { options }),
  };
};

const asIs = (config: ViewConfig) => config;

interface ViewDraftOptions {
  /** Quiet period after the last change before it is saved. */
  delayMs: number;
  /** What the view stores when the draft starts. */
  saved: ViewConfig;
  /**
   * Sends the draft's `turn`-th save, which outlives its page, answering what the view stores now;
   * rejects when it isn't saved (and says why itself).
   */
  send: (save: ViewSave, turn: number) => Promise<ViewConfig>;
  /** The view's type: the options a draft changes are this type's. */
  type: string;
}

/**
 * A view's configuration as the page edits it, kept with what the view stores. Changes apply at
 * once and are saved after `delayMs`, or on `flush`, one request at a time in the order they were
 * made. Each draft is compared with the config last *sent*, not the last one confirmed: a change
 * undone while the change's own save is in flight is saved too. A failed save is forgotten, so the
 * next draft is compared with what the view still stores.
 *
 * `stored` hands over the view as the page now reads it. A change made elsewhere (the copilot, a
 * teammate) replaces the parts it changed; the rest of the draft stays, an unfinished filter row
 * included. It waits while a change or a save is under way: the save names only its own parts, and
 * its answer then carries both.
 *
 * `leave` is for a page that may be going, when nothing can wait: no timer fires and no answer
 * comes once it has gone. What hasn't left goes at once, past any save still unanswered, and the
 * saves queued behind that one stay back. Nothing cancels the saves it passed, and they can land
 * after it, on a page that went or one that stayed. The server keeps them in the order of their
 * turns: an older one landing last stores nothing. So the save that passes them stands for them,
 * and names every part the view may store differently however they ended.
 */
export const createViewDraft = ({ delayMs, saved, send, type }: ViewDraftOptions) => {
  let draft = saved;
  let prepare = asIs;
  // What the newest save answered carried, or what the view stored before any did.
  let landed = saved;
  // The saves newer than that one and not answered, oldest first.
  let onTheirWay: { config: ViewConfig; turn: number }[] = [];
  // The newest word of what the view stores, until the draft can take it in.
  let stored: ViewConfig | null = null;
  // A change not handed to the queue yet.
  let unsaved = false;
  let saving = 0;
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // How many saves went out, and how often the page was left.
  let sends = 0;
  let leavings = 0;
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
    const known = landed;
    const now = stored;
    landed = now;
    stored = null;
    const parts = sharedConfigChanges(known, now);
    const options = changesOptions(known, now, type);
    if (options || Object.keys(parts).length > 0) {
      show({ ...draft, ...parts, options: options ? now.options : draft.options });
    }
  };

  /** Sends what `next` calls for, if anything. */
  const run = async (next: ViewConfig) => {
    const lastSent = onTheirWay.at(-1)?.config ?? landed;
    const mayStore = [landed, ...onTheirWay.map(({ config }) => config)];
    const save = nextViewSave(lastSent, next, type, mayStore);
    if (save === null) {
      return;
    }
    sends += 1;
    const sending = { config: savableConfig(next), turn: sends };
    onTheirWay.push(sending);
    try {
      // The answer, not the page's read of it: the page renders it after this settles, and until
      // then shows an older save's echo, which would pass for a change made elsewhere.
      const answer = await send(save, sending.turn);
      if (onTheirWay.includes(sending)) {
        landed = sending.config;
        stored = answer;
        // What's older can't change the view now, wherever it is.
        onTheirWay = onTheirWay.filter(({ turn }) => turn > sending.turn);
      }
    } catch {
      // The view keeps what it had; the save's mutation showed why.
      onTheirWay = onTheirWay.filter((other) => other !== sending);
    }
  };

  /** Puts `turn` on the queue; once it is over, the draft can take in what the view stores. */
  const enqueue = (turn: (before: Promise<void>) => Promise<void>) => {
    saving += 1;
    const before = queue;
    // `run` never rejects, so neither does the queue.
    queue = (async () => {
      await turn(before);
      saving -= 1;
      takeStored();
    })();
  };

  /** Resolves once no save is left: `leave` can put one on the queue past a turn it ends early. */
  const drained = async (): Promise<void> => {
    const last = queue;
    await last;
    if (last !== queue) {
      await drained();
    }
  };

  /** Saves what's pending now, resolving once every save has settled. */
  const flush = () => {
    clearTimeout(timer);
    if (unsaved) {
      unsaved = false;
      const next = prepare(draft);
      const leavingsSoFar = leavings;
      enqueue(async (before) => {
        await before;
        if (leavingsSoFar === leavings) {
          await run(next);
        }
      });
    }
    return drained();
  };

  /** Whether the draft holds what the view may not store yet, for `leave` to send. */
  const pending = () => unsaved || saving > 0;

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
    /** Sends what hasn't left yet, now, past any save still unanswered. */
    leave: () => {
      clearTimeout(timer);
      if (!pending()) {
        return;
      }
      unsaved = false;
      leavings += 1;
      const next = prepare(draft);
      enqueue(async (before) => {
        await Promise.all([before, run(next)]);
      });
    },
    pending,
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
