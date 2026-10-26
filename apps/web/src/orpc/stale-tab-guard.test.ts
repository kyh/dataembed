import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import type {
  LeaveTarget,
  NoticeStorage,
  StaleTabGuardDeps,
  StaleTabNotice,
} from "./stale-tab-guard";
import {
  createStaleTabGuard,
  leaveTargetFor,
  RECHECK_INTERVAL_MS,
  RELOAD_HOLD_MS,
  STALE_TAB_NOTICE_KEY,
  STALE_TAB_NOTICE_TTL_MS,
  storeStaleTabNotice,
  takeStaleTabNotice,
} from "./stale-tab-guard";
import { isStaleWorkspaceError, staleWorkspaceError } from "./stale-workspace";

/** A clock whose timers run only when the test moves time on. */
const fakeClock = () => {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    advance: (ms: number) => {
      now += ms;
      for (const [id, timer] of [...timers].toSorted(([, a], [, b]) => a.at - b.at)) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    now: () => now,
    pending: () => timers.size,
    setTimeout: (callback: () => void, ms: number) => {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
  };
};

interface Harness {
  clock: ReturnType<typeof fakeClock>;
  guard: ReturnType<typeof createStaleTabGuard>;
  leaves: LeaveTarget[];
  notices: StaleTabNotice[];
  state: { path: string; unsaved: boolean; writing: boolean };
  toasts: { reload: () => void; workspaceName: string | null }[];
}

const harness = (overrides: Partial<StaleTabGuardDeps<number>> = {}): Harness => {
  const clock = fakeClock();
  const leaves: LeaveTarget[] = [];
  const notices: StaleTabNotice[] = [];
  const toasts: Harness["toasts"] = [];
  const state = { path: "/objects/companies", unsaved: false, writing: false };
  const guard = createStaleTabGuard<number>({
    clearTimeout: clock.clearTimeout,
    hasUnsavedWork: () => state.unsaved,
    isWriting: () => state.writing,
    leave: (target) => leaves.push(target),
    now: clock.now,
    pathname: () => state.path,
    saveNotice: (notice) => notices.push(notice),
    setTimeout: clock.setTimeout,
    showStaleToast: (toast) => toasts.push(toast),
    workspaceName: (id) => (id === "ws-shared" ? "Shared" : null),
    ...overrides,
  });
  return { clock, guard, leaves, notices, state, toasts };
};

/** A harness whose tab shows the "Shared" workspace. */
const onShared = () => {
  const setup = harness();
  setup.guard.remember("ws-shared");
  return setup;
};

/** What a held call settles with: a stale-workspace error, or "sent" if it went through. */
const outcome = async (call: Promise<unknown>) => {
  try {
    await call;
    return "sent";
  } catch (error) {
    return error instanceof Error && isStaleWorkspaceError(error) ? "stale" : "other";
  }
};

const send = () => Promise.resolve("answer");

describe("a stale-workspace refusal", () => {
  test("leaves the page once and saves a notice for the next one", () => {
    const { clock, guard, leaves, notices, state } = onShared();
    state.writing = true;
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, ["reload"]);
    assert.deepEqual(notices, [
      {
        at: clock.now(),
        fromWorkspaceId: "ws-shared",
        fromWorkspaceName: "Shared",
        lostChange: true,
      },
    ]);
    assert.equal(guard.isStale(), true);
  });

  test("a refused read with nothing being saved lost no change", () => {
    const { guard, notices } = onShared();
    guard.onError(staleWorkspaceError());
    assert.equal(notices[0]?.lostChange, false);
  });

  test("a second refusal doesn't leave again, even once the hold ran out", async () => {
    const { clock, guard, leaves, notices, toasts } = onShared();
    guard.onError(staleWorkspaceError());
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(toasts.length, 0);

    // The reload was stopped: a held call gives up, and calls go out again.
    const held = outcome(guard.hold(send));
    clock.advance(RELOAD_HOLD_MS);
    assert.equal(await held, "stale");
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(notices.length, 1);
    // Instead the person is told, and offered the reload.
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.workspaceName, "Shared");
  });

  test("with unsaved work the tab stays, shows the toast, and doesn't hold calls", async () => {
    const { guard, leaves, notices, state, toasts } = onShared();
    state.unsaved = true;
    guard.onError(staleWorkspaceError());
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, []);
    assert.deepEqual(notices, []);
    assert.equal(toasts.length, 2);
    assert.equal(guard.isStale(), true);
    assert.equal(await outcome(guard.hold(send)), "sent");
  });

  test("the toast's Reload leaves as a stale tab, with a notice", () => {
    const { guard, leaves, notices, state, toasts } = onShared();
    state.unsaved = true;
    state.path = "/objects/companies/rec_1";
    guard.onError(staleWorkspaceError());
    toasts[0]?.reload();
    assert.deepEqual(leaves, ["home"]);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.lostChange, false);
  });

  test("other CONFLICTs and errors never leave", () => {
    const { guard, leaves, toasts } = onShared();
    guard.onError(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' }));
    guard.onError(new ORPCError("NOT_FOUND"));
    guard.onError(new Error("Failed to fetch"));
    assert.deepEqual(leaves, []);
    assert.deepEqual(toasts, []);
    assert.equal(guard.isStale(), false);
  });

  test("from a workspace's detail page the tab goes home instead of reloading", () => {
    const { guard, leaves, state } = onShared();
    state.path = "/settings/data-sources/ds_1";
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, ["home"]);
  });
});

describe("calls while leaving", () => {
  test("are held, then fail as stale after RELOAD_HOLD_MS, and calls go out again", async () => {
    const { clock, guard } = onShared();
    guard.onError(staleWorkspaceError());
    let settled = false;
    const held = outcome(guard.hold(send)).then((result) => {
      settled = true;
      return result;
    });
    clock.advance(RELOAD_HOLD_MS - 1);
    await Promise.resolve();
    assert.equal(settled, false);
    clock.advance(1);
    assert.equal(await held, "stale");
    assert.equal(await outcome(guard.hold(send)), "sent");
  });

  test("a page restored from the back/forward cache is live again at once", async () => {
    const { clock, guard, leaves } = onShared();
    guard.onError(staleWorkspaceError());
    const held = outcome(guard.hold(send));
    guard.onPageShow(false);
    assert.equal(clock.pending(), 1);
    guard.onPageShow(true);
    assert.equal(await held, "stale");
    assert.equal(clock.pending(), 0);
    assert.equal(await outcome(guard.hold(send)), "sent");
    // Still stale, and already left once: it stays, and says so.
    guard.onError(staleWorkspaceError());
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(guard.isStale(), true);
  });
});

describe("rememberTabWorkspace", () => {
  test("the first page sets the tab's workspace; the same one again changes nothing", () => {
    const { guard, leaves } = harness();
    assert.equal(guard.workspaceId(), null);
    guard.remember("ws-shared");
    guard.remember("ws-shared");
    assert.equal(guard.workspaceId(), "ws-shared");
    assert.deepEqual(leaves, []);
    assert.equal(guard.isStale(), false);
  });

  test("a page rendered for another workspace leaves, with a notice of no lost change", () => {
    const { guard, leaves, notices, state } = onShared();
    state.writing = true;
    guard.remember("ws-own");
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(notices[0]?.fromWorkspaceId, "ws-shared");
    assert.equal(notices[0]?.lostChange, false);
    assert.equal(guard.isStale(), true);
  });

  test("not while already leaving", () => {
    const { guard, leaves } = onShared();
    guard.onError(staleWorkspaceError());
    guard.remember("ws-own");
    assert.deepEqual(leaves, ["reload"]);
  });

  test("a not-found page of the new workspace sends a record page home", () => {
    const { guard, leaves, state } = onShared();
    state.path = "/objects/companies/rec_1";
    guard.remember("ws-own");
    assert.deepEqual(leaves, ["home"]);
  });
});

describe("reloadNow", () => {
  test("a tab not known to be stale just reloads, where it is, without a notice", () => {
    const { guard, leaves, notices, state } = onShared();
    state.path = "/objects/companies/rec_1";
    guard.reloadNow();
    assert.deepEqual(leaves, ["reload"]);
    assert.deepEqual(notices, []);
  });
});

describe("recheck", () => {
  test("runs at most once per RECHECK_INTERVAL_MS, and only once the tab knows its workspace", () => {
    const { clock, guard } = harness();
    let checks = 0;
    const check = () => {
      checks += 1;
    };
    guard.recheck(check);
    assert.equal(checks, 0);
    guard.remember("ws-shared");
    guard.recheck(check);
    guard.recheck(check);
    assert.equal(checks, 1);
    clock.advance(RECHECK_INTERVAL_MS - 1);
    guard.recheck(check);
    assert.equal(checks, 1);
    clock.advance(1);
    guard.recheck(check);
    assert.equal(checks, 2);
  });

  test("not while leaving", () => {
    const { clock, guard } = onShared();
    guard.onError(staleWorkspaceError());
    clock.advance(1);
    let checks = 0;
    guard.recheck(() => {
      checks += 1;
    });
    assert.equal(checks, 0);
  });
});

describe("leaveTargetFor", () => {
  test("a workspace's detail pages go home", () => {
    for (const path of [
      "/objects/companies/rec_1",
      "/objects/companies/rec_1/",
      "/settings/data-sources/ds_1",
      "/settings/objects/companies",
      "/settings/plugins/web-search",
    ]) {
      assert.equal(leaveTargetFor(path), "home", path);
    }
  });

  test("every other page reloads", () => {
    for (const path of [
      "/home",
      "/objects/companies",
      "/objects/companies/",
      "/settings/data-sources",
      "/settings/members",
      "/settings/objects",
    ]) {
      assert.equal(leaveTargetFor(path), "reload", path);
    }
  });
});

/** A sessionStorage stand-in. */
const memoryStorage = () => {
  const items = new Map<string, string>();
  const storage: NoticeStorage = () => ({
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  });
  return { items, storage };
};

const notice = (at: number): StaleTabNotice => ({
  at,
  fromWorkspaceId: "ws-shared",
  fromWorkspaceName: "Shared",
  lostChange: true,
});

/** sessionStorage where site data is blocked: reading the property throws. */
const blocked: NoticeStorage = () => {
  throw new Error("SecurityError");
};

describe("the notice", () => {
  test("is read once", () => {
    const { items, storage } = memoryStorage();
    storeStaleTabNotice(storage, notice(5000));
    assert.equal(items.has(STALE_TAB_NOTICE_KEY), true);
    assert.deepEqual(takeStaleTabNotice(storage, 6000), notice(5000));
    assert.equal(items.has(STALE_TAB_NOTICE_KEY), false);
    assert.equal(takeStaleTabNotice(storage, 6000), null);
  });

  test("expires, and is removed anyway", () => {
    const { items, storage } = memoryStorage();
    storeStaleTabNotice(storage, notice(5000));
    assert.deepEqual(takeStaleTabNotice(storage, 5000 + STALE_TAB_NOTICE_TTL_MS), notice(5000));
    storeStaleTabNotice(storage, notice(5000));
    assert.equal(takeStaleTabNotice(storage, 5001 + STALE_TAB_NOTICE_TTL_MS), null);
    assert.equal(items.has(STALE_TAB_NOTICE_KEY), false);
  });

  test("anything unreadable under the key is dropped", () => {
    const { items, storage } = memoryStorage();
    for (const raw of ["{", '"text"', JSON.stringify({ at: 5000, fromWorkspaceId: "" })]) {
      items.set(STALE_TAB_NOTICE_KEY, raw);
      assert.equal(takeStaleTabNotice(storage, 5000), null);
      assert.equal(items.has(STALE_TAB_NOTICE_KEY), false);
    }
  });

  test("blocked storage means no notice, not an error", () => {
    assert.doesNotThrow(() => storeStaleTabNotice(blocked, notice(5000)));
    assert.equal(takeStaleTabNotice(blocked, 5000), null);
  });
});
