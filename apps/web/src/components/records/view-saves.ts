import type { ViewConfig } from "@repo/contract/crm/view-schema";

import { changesSavedView, savableConfig } from "./view-config";

/**
 * What to send for a draft, given the config last sent for the view: its savable form, or `null`
 * when the view would store the same thing (an unfinished filter row, a search, a change undone).
 */
export const nextViewSave = (lastSent: ViewConfig, draft: ViewConfig): ViewConfig | null =>
  changesSavedView(lastSent, draft) ? savableConfig(draft) : null;

interface ViewSavesOptions {
  /** A save failed; the view keeps what it had. */
  onError: (error: Error) => void;
  /** What the view stores when the draft starts. */
  saved: ViewConfig;
  /** Sends one config to the server; rejects when it isn't saved. */
  send: (config: ViewConfig) => Promise<void>;
}

/**
 * Saves a view's drafts one request at a time, in the order they were made, so an older save
 * can't land after a newer one. Each draft is compared with the config last *sent*, not the last
 * one confirmed: a change undone while the change's own save is in flight is saved too. A failed
 * save is forgotten, so the next draft is compared with what the view still stores.
 *
 * Returns `save(draft)`, which resolves once that draft (and every one before it) has settled.
 */
export const createViewSaves = ({ onError, saved, send }: ViewSavesOptions) => {
  let lastSent = saved;
  let queue: Promise<void> = Promise.resolve();

  const run = async (draft: ViewConfig) => {
    const config = nextViewSave(lastSent, draft);
    if (config === null) {
      return;
    }
    const previous = lastSent;
    lastSent = config;
    try {
      await send(config);
    } catch (error) {
      lastSent = previous;
      onError(error instanceof Error ? error : new Error("Couldn't save the view."));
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
