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
 * would store the same thing (an unfinished filter row, a search, a change undone).
 */
export const nextViewSave = (
  lastSent: ViewConfig,
  draft: ViewConfig,
  type: string,
): ViewSave | null => {
  const savable = savableConfig(draft);
  const config = sharedConfigChanges(lastSent, savable);
  const options = optionChanges(lastSent, savable, type);
  const save: ViewSave = {
    ...(Object.keys(config).length > 0 && { config }),
    ...(Object.keys(options).length > 0 && { options }),
  };
  return Object.keys(save).length > 0 ? save : null;
};

const asIs = (config: ViewConfig) => config;

interface ViewDraftOptions {
  /** Quiet period after the last change before it is saved. */
  delayMs: number;
  /** What the view stores when the draft starts. */
  saved: ViewConfig;
  /** Sends one save, answering what the view stores now; rejects when it isn't saved (and says why itself). */
  send: (save: ViewSave) => Promise<ViewConfig>;
  /** The view's type: the options a draft changes are this type's. */
  type: string;
}

/**
 * A view's configuration as the page edits it, kept with what the view stores. Changes apply at
 * once and are saved after `delayMs`, or on `flush`, one request at a time in the order they were
 * made, so an older save can't land after a newer one. Each draft is compared with the config last
 * *sent*, not the last one confirmed: a change undone while the change's own save is in flight is
 * saved too. A failed save is forgotten, so the next draft is compared with what the view still
 * stores.
 *
 * `stored` hands over the view as the page now reads it. A change made elsewhere (the copilot, a
 * teammate) replaces the parts it changed; the rest of the draft stays, an unfinished filter row
 * included. It waits while a change or a save is under way: the save names only its own parts, and
 * its answer then carries both.
 */
export const createViewDraft = ({ delayMs, saved, send, type }: ViewDraftOptions) => {
  let draft = saved;
  let prepare = asIs;
  let lastSent = saved;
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
    const known = lastSent;
    const now = stored;
    lastSent = now;
    stored = null;
    const parts = sharedConfigChanges(known, now);
    const options = changesOptions(known, now, type);
    if (options || Object.keys(parts).length > 0) {
      show({ ...draft, ...parts, options: options ? now.options : draft.options });
    }
  };

  const run = async (next: ViewConfig) => {
    const save = nextViewSave(lastSent, next, type);
    if (save === null) {
      return;
    }
    const previous = lastSent;
    lastSent = savableConfig(next);
    try {
      // The answer, not the page's read of it: the page renders it after this settles, and until
      // then shows an older save's echo, which would pass for a change made elsewhere.
      stored = await send(save);
    } catch {
      // The view keeps what it had; the save's mutation showed why.
      lastSent = previous;
    }
  };

  /** Saves what's pending now, resolving once every save so far has settled. */
  const flush = (): Promise<void> => {
    clearTimeout(timer);
    if (!unsaved) {
      return queue;
    }
    unsaved = false;
    saving += 1;
    const before = queue;
    const next = prepare(draft);
    // `run` never rejects, so neither does the queue.
    queue = (async () => {
      await before;
      await run(next);
      saving -= 1;
      takeStored();
    })();
    return queue;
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
