import { z } from "zod";

import { isStaleWorkspaceError, staleWorkspaceError } from "./stale-workspace";
import type { UnsavedWork } from "./unsaved-work";

/*
 * A tab is stale when it shows another workspace than the one its session acts in now: another
 * tab switched workspaces, or the person was removed from this one. The server refuses each call
 * from it with a stale-workspace CONFLICT (`WORKSPACE_HEADER`), so the tab has to leave the page.
 * This module decides when and where, without touching the browser itself: `react.tsx` wires it
 * to `window`, `sessionStorage`, the query cache and the toasts.
 */

/** Where a stale tab goes: the same page reloaded, or home. */
export type LeaveTarget = "home" | "reload";

/** What the next page tells the person about the reload (`StaleTabNotice` in the app layout). */
export interface StaleTabNotice {
  /** When the tab left, in milliseconds since the epoch. */
  at: number;
  fromWorkspaceId: string;
  /** As the tab's cache knew it, or null. */
  fromWorkspaceName: string | null;
  /** The refused call was a write, so the person's change was lost. */
  lostChange: boolean;
}

/** What the persistent "this tab is out of date" toast says, and its Reload action. */
export interface StaleToast {
  /** The refused call was a write: the person's last change wasn't saved. */
  lostChange: boolean;
  reload: () => void;
  /** Why the tab stayed instead of leaving (`unsavedWork`), or null. */
  unsaved: UnsavedWork | null;
  /** The workspace the tab shows, as its cache knows it, or null. */
  workspaceName: string | null;
}

/** How long a call made while the tab leaves waits for the page to be replaced. */
export const RELOAD_HOLD_MS = 8000;

/** The shortest time between two re-checks when the tab is shown or focused again. */
export const RECHECK_INTERVAL_MS = 15_000;

/** The sessionStorage key a notice waits under for the next page. */
export const STALE_TAB_NOTICE_KEY = "dataembed:stale-tab-notice";

/** How old a notice may be and still be shown: older ones are from another visit. */
export const STALE_TAB_NOTICE_TTL_MS = 60_000;

/**
 * Pages whose path names something of one workspace: an object (its grid and its records,
 * including People, Companies and Deals, which can be renamed or deleted too), a data source, or
 * an object's or a plugin's settings. Reloaded in another workspace they would only say "Not
 * found".
 */
const WORKSPACE_DETAIL_PATHS = [
  /^\/objects\/[^/]+/u,
  /^\/settings\/(?:data-sources|objects|plugins)\/[^/]+/u,
];

/** Where a stale tab on `pathname` goes: home from a workspace's own page, else a reload. */
export const leaveTargetFor = (pathname: string): LeaveTarget =>
  WORKSPACE_DETAIL_PATHS.some((path) => path.test(pathname)) ? "home" : "reload";

export interface StaleTabGuardDeps<TTimer> {
  clearTimeout: (timer: TTimer) => void;
  /** Takes down the toast `showStaleToast` put up: the tab is current again, or left the app. */
  dismissStaleToast: () => void;
  /** Replaces the page; `leaveTargetFor` picks where. */
  leave: (target: LeaveTarget) => void;
  now: () => number;
  pathname: () => string;
  saveNotice: (notice: StaleTabNotice) => void;
  setTimeout: (callback: () => void, ms: number) => TTimer;
  /** Tells the person the tab is out of date, and offers `reload` (`StaleToast`). */
  showStaleToast: (stale: StaleToast) => void;
  /** What leaving now would throw away (`unsavedWork`), or null. */
  unsavedWork: () => UnsavedWork | null;
  /** The workspace's name as the tab's cache knows it, or null. */
  workspaceName: (workspaceId: string) => string | null;
}

/** What the guard knows of a failed call. */
export interface FailedCall {
  /** The procedure may change something (`isWriteProcedure`): refused, the change was lost. */
  write: boolean;
}

export interface StaleTabGuard {
  /**
   * The tab is about to open another workspace itself (a switch, a new workspace, leaving or
   * deleting this one, accepting an invitation): from now until the page is replaced, calls are
   * held and stale refusals ignored, so the tab neither reloads where it is nor says another tab
   * moved it. Call it right before the call that moves the session; the returned `cancel`, when
   * that call fails, sends the held calls and lets the tab carry on.
   */
  expectLeave: () => () => void;
  /**
   * The tab left the app's pages (a client navigation to the docs, which share only the root
   * layout): it no longer shows a workspace, so its calls go without one and are never stale.
   */
  forget: () => void;
  /**
   * Sends a call (`send`), or, while the tab is leaving, holds it (see `createStaleTabGuard`). A
   * call that named the tab's workspace and was answered, sent after the tab was found stale,
   * means it is current again.
   */
  hold: <TResult>(send: () => Promise<TResult>) => Promise<TResult>;
  /** The tab is known to be out of date. */
  isStale: () => boolean;
  /** Every failed call's error. */
  onError: (error: Error, call: FailedCall) => void;
  /** The browser's `pageshow`. */
  onPageShow: (persisted: boolean) => void;
  /** Runs `check` (a call that finds out whether the tab is stale) at most every 15 s. */
  recheck: (check: () => void) => void;
  /** The person asked to reload: leaves as a stale tab would, or reloads a tab that isn't. */
  reloadNow: () => void;
  /** The workspace a page the server rendered is for (`rememberTabWorkspace`). */
  remember: (workspaceId: string) => void;
  /** The workspace this tab shows, once a page told it. */
  workspaceId: () => string | null;
}

interface HeldCall<TTimer> {
  reject: (error: Error) => void;
  /** Sends the call after all, settling the caller's promise with its answer. */
  release: () => Promise<void>;
  timer: TTimer;
}

/**
 * The stale-tab state machine:
 * - A stale-workspace CONFLICT from any call marks the tab stale. With nothing unsaved on the
 *   page, the tab leaves (`leaveTargetFor`), once per page, and leaves a notice for the next
 *   page; the notice says a change was lost when the refused call was a write. With unsaved work
 *   it stays, and a persistent toast says why; calls keep failing with the CONFLICT, so the
 *   page's own "out of date" states show.
 * - A call answered after that (the other tab switched back) clears it, and the toast goes.
 * - While leaving, calls are held rather than sent: the server would refuse each one, and nobody
 *   will be left to read the answer. If the page is never replaced (the reload was stopped), a
 *   held call fails as stale after `RELOAD_HOLD_MS`, and calls are sent again.
 * - The tab leaving on purpose (`expectLeave`) holds calls the same way, and ignores refusals.
 * - A page rendered for another workspace than the tab's (a client navigation after the session
 *   moved) leaves too.
 * - A page restored from the back/forward cache may have been frozen while leaving: it is live
 *   again, its held calls fail as stale at once, and it stays on the page.
 */
export const createStaleTabGuard = <TTimer>(deps: StaleTabGuardDeps<TTimer>): StaleTabGuard => {
  let tabWorkspaceId: string | null = null;
  let stale = false;
  /** Leaving: calls are held. */
  let reloading = false;
  /** Leaving on purpose (`expectLeave`): refusals are expected, and say nothing. */
  let leaveExpected = false;
  /** A stale-workspace refusal has made this page leave once already. */
  let reloadedForRefusal = false;
  let lastRecheckAt: number | null = null;
  /** Calls sent so far, numbered in order. */
  let sentCalls = 0;
  /** The last call sent before the tab was found stale: its answer may predate the change. */
  let lastCallBeforeStale = 0;
  const held = new Set<HeldCall<TTimer>>();

  const saveNotice = (lostChange: boolean) => {
    if (tabWorkspaceId !== null) {
      deps.saveNotice({
        at: deps.now(),
        fromWorkspaceId: tabWorkspaceId,
        fromWorkspaceName: deps.workspaceName(tabWorkspaceId),
        lostChange,
      });
    }
  };

  const leave = (lostChange: boolean) => {
    reloading = true;
    saveNotice(lostChange);
    deps.leave(leaveTargetFor(deps.pathname()));
  };

  const markStale = () => {
    stale = true;
    lastCallBeforeStale = sentCalls;
  };

  const markCurrent = () => {
    stale = false;
    reloadedForRefusal = false;
    deps.dismissStaleToast();
  };

  const send = async <TResult>(call: () => Promise<TResult>): Promise<TResult> => {
    sentCalls += 1;
    const number = sentCalls;
    // Without the header the server answers for whichever workspace is active: no proof.
    const named = tabWorkspaceId !== null;
    const result = await call();
    if (named && stale && !reloading && number > lastCallBeforeStale) {
      markCurrent();
    }
    return result;
  };

  /** The page wasn't replaced in time: calls go out again. */
  const stopHolding = () => {
    reloading = false;
    if (leaveExpected) {
      // The page that was to open is still loading, or was stopped: a refusal now shows the
      // toast rather than reloading here, which would cancel that navigation.
      leaveExpected = false;
      reloadedForRefusal = true;
    }
  };

  const untilLeft = <TResult>(call: () => Promise<TResult>) =>
    // oxlint-disable-next-line promise/avoid-new -- settles from a timer, which has no promise form here
    new Promise<TResult>((resolve, reject) => {
      const heldCall: HeldCall<TTimer> = {
        reject,
        release: async () => {
          try {
            resolve(await send(call));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
        timer: deps.setTimeout(() => {
          held.delete(heldCall);
          stopHolding();
          reject(staleWorkspaceError());
        }, RELOAD_HOLD_MS),
      };
      held.add(heldCall);
    });

  /** Stops leaving: held calls go out after all, and new ones are sent. */
  const releaseHeld = () => {
    leaveExpected = false;
    reloading = false;
    const calls = [...held];
    held.clear();
    for (const call of calls) {
      deps.clearTimeout(call.timer);
      void call.release();
    }
  };

  const guard: StaleTabGuard = {
    expectLeave: () => {
      reloading = true;
      leaveExpected = true;
      return () => {
        if (leaveExpected) {
          releaseHeld();
        }
      };
    },
    forget: () => {
      tabWorkspaceId = null;
      if (stale) {
        markCurrent();
      }
      reloadedForRefusal = false;
      // A leave still under way ended with the app's pages: its held calls go out, now naming no
      // workspace, and nothing is left to surface as stale once the tab is back in the app.
      releaseHeld();
    },
    hold: (call) => (reloading ? untilLeft(call) : send(call)),
    isStale: () => stale,
    onError: (error, { write }) => {
      // A tab that names no workspace is never refused as stale; one leaving on purpose expects
      // the refusals its own switch causes.
      if (tabWorkspaceId === null || leaveExpected || !isStaleWorkspaceError(error)) {
        return;
      }
      markStale();
      if (reloading) {
        return;
      }
      // Leaving would throw the work away, and a page that already left once (and was stopped,
      // or brought back) shouldn't again: the person decides when to reload.
      const unsaved = deps.unsavedWork();
      if (reloadedForRefusal || unsaved !== null) {
        deps.showStaleToast({
          lostChange: write,
          reload: guard.reloadNow,
          unsaved,
          workspaceName: deps.workspaceName(tabWorkspaceId),
        });
        return;
      }
      reloadedForRefusal = true;
      leave(write);
    },
    onPageShow: (persisted) => {
      if (!persisted) {
        return;
      }
      reloading = false;
      leaveExpected = false;
      for (const call of held) {
        deps.clearTimeout(call.timer);
        call.reject(staleWorkspaceError());
      }
      held.clear();
    },
    recheck: (check) => {
      if (tabWorkspaceId === null || reloading) {
        return;
      }
      const now = deps.now();
      if (lastRecheckAt !== null && now - lastRecheckAt < RECHECK_INTERVAL_MS) {
        return;
      }
      lastRecheckAt = now;
      check();
    },
    reloadNow: () => {
      if (stale) {
        leave(false);
      } else {
        reloading = true;
        deps.leave("reload");
      }
    },
    remember: (workspaceId) => {
      if (tabWorkspaceId === null) {
        tabWorkspaceId = workspaceId;
      } else if (tabWorkspaceId !== workspaceId && !reloading) {
        // The server already renders the other workspace, while every call from this tab would
        // still be refused as this one. A load starts the guard afresh, so it can't loop.
        markStale();
        leave(false);
      }
    },
    workspaceId: () => tabWorkspaceId,
  };
  return guard;
};

const storedNotice = z.object({
  at: z.number(),
  fromWorkspaceId: z.string().min(1),
  fromWorkspaceName: z.string().nullable(),
  lostChange: z.boolean(),
});

/**
 * The part of `Storage` a notice needs, behind a getter: reading `window.sessionStorage` itself
 * throws where site data is blocked.
 */
export type NoticeStorage = () => Pick<Storage, "getItem" | "removeItem" | "setItem">;

/** Leaves `notice` for the next page. Storage may be full or blocked: then there's no notice. */
export const storeStaleTabNotice = (storage: NoticeStorage, notice: StaleTabNotice) => {
  try {
    storage().setItem(STALE_TAB_NOTICE_KEY, JSON.stringify(notice));
  } catch {
    // Best effort: the page still leaves, without the notice.
  }
};

const parseNotice = (raw: string): StaleTabNotice | null => {
  try {
    const parsed = storedNotice.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * Takes the notice a stale tab left (it is shown once), unless it is older than
 * `STALE_TAB_NOTICE_TTL_MS` (from another visit) or unreadable.
 */
export const takeStaleTabNotice = (storage: NoticeStorage, now: number): StaleTabNotice | null => {
  let raw: string | null = null;
  try {
    const stored = storage();
    raw = stored.getItem(STALE_TAB_NOTICE_KEY);
    stored.removeItem(STALE_TAB_NOTICE_KEY);
  } catch {
    return null;
  }
  const notice = raw === null ? null : parseNotice(raw);
  return notice !== null && now - notice.at <= STALE_TAB_NOTICE_TTL_MS ? notice : null;
};
