import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ViewConfig, ViewSharedConfig } from "@repo/contract/crm/view-schema";

import { changesOptions, changesSharedConfig, savableConfig, sharedConfigOf } from "./view-config";

/** What one save sends (`views.update`): the shared parts, the view type's options, or both. */
export interface ViewSave {
  config?: ViewSharedConfig;
  options?: JsonObject;
}

/**
 * What to send for a draft of a view of `type`, given the config last sent for the view: the
 * savable shared parts when they changed, the type's options when they did, or `null` when the
 * view would store the same thing (an unfinished filter row, a search, a change undone).
 */
export const nextViewSave = (
  lastSent: ViewConfig,
  draft: ViewConfig,
  type: string,
): ViewSave | null => {
  const savable = savableConfig(draft);
  const save: ViewSave = {};
  if (changesSharedConfig(lastSent, savable)) {
    save.config = sharedConfigOf(savable);
  }
  if (changesOptions(lastSent, savable, type)) {
    save.options = savable.options[type] ?? {};
  }
  return save.config === undefined && save.options === undefined ? null : save;
};

interface ViewSavesOptions {
  /** What the view stores when the draft starts. */
  saved: ViewConfig;
  /** Sends one save to the server; rejects when it isn't saved (and says why itself). */
  send: (save: ViewSave) => Promise<void>;
  /** The view's type: the options a draft changes are this type's. */
  type: string;
}

/**
 * Saves a view's drafts one request at a time, in the order they were made, so an older save
 * can't land after a newer one. Each draft is compared with the config last *sent*, not the last
 * one confirmed: a change undone while the change's own save is in flight is saved too. A failed
 * save is forgotten, so the next draft is compared with what the view still stores.
 *
 * Returns `save(draft)`, which resolves once that draft (and every one before it) has settled.
 */
export const createViewSaves = ({ saved, send, type }: ViewSavesOptions) => {
  let lastSent = saved;
  let queue: Promise<void> = Promise.resolve();

  const run = async (draft: ViewConfig) => {
    const save = nextViewSave(lastSent, draft, type);
    if (save === null) {
      return;
    }
    const previous = lastSent;
    lastSent = savableConfig(draft);
    try {
      await send(save);
    } catch {
      // The view keeps what it had; the save's mutation showed why.
      lastSent = previous;
    }
  };

  return (draft: ViewConfig): Promise<void> => {
    const before = queue;
    // `run` never rejects, so neither does the queue.
    queue = (async () => {
      await before;
      await run(draft);
    })();
    return queue;
  };
};
