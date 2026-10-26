import { z } from "zod";

import { isStaleWorkspaceError, staleWorkspaceError } from "./stale-workspace";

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
  /** A change was being saved when the server refused it, so it was lost. */
  lostChange: boolean;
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
 * Pages whose path names something of one workspace (a record, a data source, an object's or a
 * plugin's settings). Reloaded in another workspace they would only say "Not found".
 */
const WORKSPACE_DETAIL_PATHS = [
  /^\/objects\/[^/]+\/[^/]+/u,
  /^\/settings\/(?:data-sources|objects|plugins)\/[^/]+/u,
];

/** Where a stale tab on `pathname` goes: home from a workspace's detail page, else a reload. */
export const leaveTargetFor = (pathname: string): LeaveTarget =>
  WORKSPACE_DETAIL_PATHS.some((path) => path.test(pathname)) ? "home" : "reload";

export interface StaleTabGuardDeps<TTimer> {
  clearTimeout: (timer: TTimer) => void;
  /** Something typed or open on the page that leaving would throw away (`hasUnsavedWork`). */
  hasUnsavedWork: () => boolean;
  /** A change is being saved right now. */
  isWriting: () => boolean;
  /** Replaces the page; `leaveTargetFor` picks where. */
  leave: (target: LeaveTarget) => void;
  now: () => number;
  pathname: () => string;
  saveNotice: (notice: StaleTabNotice) => void;
  setTimeout: (callback: () => void, ms: number) => TTimer;
  /** Tells the person the tab, showing `workspaceName`, is out of date, and offers `reload`. */
  showStaleToast: (stale: { reload: () => void; workspaceName: string | null }) => void;
  /** The workspace's name as the tab's cache knows it, or null. */
  workspaceName: (workspaceId: string) => string | null;
}

export interface StaleTabGuard {
  /** Sends a call (`send`), or, while the tab is leaving, holds it (see `createStaleTabGuard`). */
  hold: <TResult>(send: () => Promise<TResult>) => Promise<TResult>;
  /** The tab is known to be out of date. */
  isStale: () => boolean;
  /** Every failed call's error. */
  onError: (error: Error) => void;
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
  timer: TTimer;
}

/**
 * The stale-tab state machine:
 * - A stale-workspace CONFLICT from any call marks the tab stale. With nothing unsaved on the
 *   page, the tab leaves (`leaveTargetFor`), once per page, and leaves a notice for the next
 *   page. With unsaved work it stays, and a persistent toast asks the person to copy it first;
 *   calls keep failing with the CONFLICT, so the page's own "out of date" states show.
 * - While leaving, calls are held rather than sent: the server would refuse each one, and nobody
 *   will be left to read the answer. If the page is never replaced (the reload was stopped), a
 *   held call fails as stale after `RELOAD_HOLD_MS`, and calls are sent again.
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
  /** A stale-workspace refusal has made this page leave once already. */
  let reloadedForRefusal = false;
  let lastRecheckAt: number | null = null;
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

  const untilLeft = () =>
    // oxlint-disable-next-line promise/avoid-new -- settles from a timer, which has no promise form here
    new Promise<never>((_resolve, reject) => {
      const call: HeldCall<TTimer> = {
        reject,
        timer: deps.setTimeout(() => {
          held.delete(call);
          reloading = false;
          reject(staleWorkspaceError());
        }, RELOAD_HOLD_MS),
      };
      held.add(call);
    });

  const guard: StaleTabGuard = {
    hold: (send) => (reloading ? untilLeft() : send()),
    isStale: () => stale,
    onError: (error) => {
      if (!isStaleWorkspaceError(error)) {
        return;
      }
      stale = true;
      if (reloading) {
        return;
      }
      // Leaving would throw the work away, and a page that already left once (and was stopped,
      // or brought back) shouldn't again: the person decides when to reload.
      if (reloadedForRefusal || deps.hasUnsavedWork()) {
        deps.showStaleToast({
          reload: guard.reloadNow,
          workspaceName: tabWorkspaceId === null ? null : deps.workspaceName(tabWorkspaceId),
        });
        return;
      }
      reloadedForRefusal = true;
      leave(deps.isWriting());
    },
    onPageShow: (persisted) => {
      if (!persisted) {
        return;
      }
      reloading = false;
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
        stale = true;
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
