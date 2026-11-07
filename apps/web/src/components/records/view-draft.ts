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
 * would store the same thing (an unfinished filter row, a search, a change undone). While the
 * last one sent is unanswered, `unanswered` is what the view stores if it doesn't land: a save that
 * can't wait to hear names the parts that differ from either.
 */
export const nextViewSave = (
  lastSent: ViewConfig,
  draft: ViewConfig,
  type: string,
  unanswered = lastSent,
): ViewSave | null => {
  const savable = savableConfig(draft);
  const config = {
    ...sharedConfigChanges(unanswered, savable),
    ...sharedConfigChanges(lastSent, savable),
  };
  const options = {
    ...optionChanges(unanswered, savable, type),
    ...optionChanges(lastSent, savable, type),
  };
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
  /** Sends one save, answering what the view stores now; rejects when it isn't saved (and says why itself). It dies with its page. */
  send: (save: ViewSave) => Promise<ViewConfig>;
  /** Sends one save as `send` does, except that it outlives its page. */
  sendLeaving: (save: ViewSave) => Promise<ViewConfig>;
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
 *
 * `leave` is for a page that may be going, when nothing can wait: no timer fires and no answer
 * comes once it has gone. What the draft holds goes at once, past any save still unanswered, and
 * the saves queued behind that one stay back. It can't count on that save landing, and that save
 * dies with the page: if it outlived it, it could land after the save sent on leaving and put an
 * older value back. So the save sent on leaving names every part the view may store differently
 * whichever way that one ended. A page that comes back had that save live on: stored or answered
 * last, it can put the older value back, in the view or in the page's read of it, and only a save
 * sent after it can tell. So once both are over the save sent on leaving goes again, and saves go
 * one at a time from there.
 *
 * The browser fails a save it cancels while `pagehide` is still reaching the page's listeners, so
 * `leave` can hear of a page going just after that save failed. A failed save stays under way until
 * its task is over, and in that task `leave` sends what it carried. It goes no further: no exit
 * after that task cut it off, and by then the view may store something newer.
 */
export const createViewDraft = ({ delayMs, saved, send, sendLeaving, type }: ViewDraftOptions) => {
  let draft = saved;
  let prepare = asIs;
  let lastSent = saved;
  // What the view stores if the save on its way doesn't land, until a save sent on leaving covers it.
  let unanswered: ViewConfig | null = null;
  // The newest word of what the view stores, until the draft can take it in.
  let stored: ViewConfig | null = null;
  // A change not handed to the queue yet.
  let unsaved = false;
  let saving = 0;
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // How many saves went out, the newest of them answered, and how often the page was left.
  let sends = 0;
  let newestAnswered = 0;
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

  /** Sends what `next` calls for, or `save` when given; answers with what landed, if it did. */
  const run = async (
    next: ViewConfig,
    leaving: boolean,
    save = nextViewSave(lastSent, next, type, unanswered ?? lastSent),
  ) => {
    if (save === null) {
      return null;
    }
    const previous = unanswered ?? lastSent;
    let landed: ViewSave | null = null;
    sends += 1;
    const sent = sends;
    lastSent = savableConfig(next);
    unanswered = leaving ? null : previous;
    try {
      // The answer, not the page's read of it: the page renders it after this settles, and until
      // then shows an older save's echo, which would pass for a change made elsewhere.
      const answer = await (leaving ? sendLeaving : send)(save);
      if (sent > newestAnswered) {
        newestAnswered = sent;
        stored = answer;
      }
      landed = save;
    } catch {
      // Under way until the task is over: if `pagehide` caused this, `leave` may be yet to hear it.
      // oxlint-disable-next-line promise/avoid-new -- a timer, which has no promise form in the browser
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      // The view keeps what it had; the save's mutation showed why. A newer save already carries
      // what this one did, and it is what `lastSent` now tells.
      if (sent === sends) {
        lastSent = previous;
      }
    }
    if (sent === sends) {
      unanswered = null;
    }
    return landed;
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
          await run(next, false);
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
    /** Sends what the view doesn't store for sure yet, now, in one save that outlives the page. */
    leave: () => {
      clearTimeout(timer);
      if (!pending()) {
        return;
      }
      const overtaking = saving > 0;
      unsaved = false;
      leavings += 1;
      const next = prepare(draft);
      enqueue(async (before) => {
        const [, landed] = await Promise.all([before, run(next, true)]);
        if (overtaking && landed !== null) {
          await run(lastSent, false, landed);
        }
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
