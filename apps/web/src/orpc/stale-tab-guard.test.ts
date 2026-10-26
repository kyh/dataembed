import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import type {
  LeaveTarget,
  NoticeStorage,
  StaleTabGuardDeps,
  StaleTabNotice,
  StaleToast,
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
import type { UnsavedWork } from "./unsaved-work";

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
  /** How often the stale toast was taken down. */
  dismissals: () => number;
  guard: ReturnType<typeof createStaleTabGuard>;
  leaves: LeaveTarget[];
  notices: StaleTabNotice[];
  state: { path: string; unsaved: UnsavedWork | null };
  toasts: StaleToast[];
}

const harness = (overrides: Partial<StaleTabGuardDeps<number>> = {}): Harness => {
  const clock = fakeClock();
  const leaves: LeaveTarget[] = [];
  const notices: StaleTabNotice[] = [];
  const toasts: StaleToast[] = [];
  let dismissed = 0;
  const state: Harness["state"] = { path: "/settings/members", unsaved: null };
  const guard = createStaleTabGuard<number>({
    clearTimeout: clock.clearTimeout,
    dismissStaleToast: () => {
      dismissed += 1;
    },
    leave: (target) => leaves.push(target),
    now: clock.now,
    pathname: () => state.path,
    saveNotice: (notice) => notices.push(notice),
    setTimeout: clock.setTimeout,
    showStaleToast: (toast) => toasts.push(toast),
    unsavedWork: () => state.unsaved,
    workspaceName: (id) => (id === "ws-shared" ? "Shared" : null),
    ...overrides,
  });
  return { clock, dismissals: () => dismissed, guard, leaves, notices, state, toasts };
};

/** A harness whose tab shows the "Shared" workspace. */
const onShared = () => {
  const setup = harness();
  setup.guard.remember("ws-shared");
  return setup;
};

const READ = { write: false };
const WRITE = { write: true };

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

/** A call the server refuses as stale. */
const refused = () => Promise.reject(staleWorkspaceError());

/** A call whose answer the test gives later. */
const pendingCall = () => {
  const resolvers: ((value: string) => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- a deferred: the test decides when the server answers (ES2023 has no Promise.withResolvers)
  const answered = new Promise<string>((resolve) => {
    resolvers.push(resolve);
  });
  return {
    answer: (value: string) => {
      for (const resolve of resolvers) {
        resolve(value);
      }
    },
    send: () => answered,
  };
};

describe("a stale-workspace refusal", () => {
  test("of a write leaves the page once and saves a notice of the lost change", () => {
    const { clock, guard, leaves, notices } = onShared();
    guard.onError(staleWorkspaceError(), WRITE);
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

  test("of a read lost no change, even while a mutation is pending", () => {
    // A team change already saved by better-auth, whose follow-up re-read is refused.
    const { guard, notices } = onShared();
    guard.onError(staleWorkspaceError(), READ);
    assert.equal(notices[0]?.lostChange, false);
  });

  test("a second refusal doesn't leave again, even once the hold ran out", async () => {
    const { clock, guard, leaves, notices, toasts } = onShared();
    guard.onError(staleWorkspaceError(), READ);
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(toasts.length, 0);

    // The reload was stopped: a held call gives up, and calls go out again.
    const held = outcome(guard.hold(send));
    clock.advance(RELOAD_HOLD_MS);
    assert.equal(await held, "stale");
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(notices.length, 1);
    // Instead the person is told, and offered the reload.
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.workspaceName, "Shared");
    assert.equal(toasts[0]?.unsaved, null);
  });

  test("with typed text the tab stays, says why, and doesn't hold calls", async () => {
    const { guard, leaves, notices, state, toasts } = onShared();
    state.unsaved = "typed";
    guard.onError(staleWorkspaceError(), READ);
    guard.onError(staleWorkspaceError(), WRITE);
    assert.deepEqual(leaves, []);
    assert.deepEqual(notices, []);
    assert.deepEqual(
      toasts.map(({ lostChange, unsaved }) => ({ lostChange, unsaved })),
      [
        { lostChange: false, unsaved: "typed" },
        { lostChange: true, unsaved: "typed" },
      ],
    );
    assert.equal(guard.isStale(), true);
    assert.equal(await outcome(guard.hold(send)), "sent");
  });

  test("with only a dialog open the toast says so", () => {
    const { guard, leaves, state, toasts } = onShared();
    state.unsaved = "open";
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, []);
    assert.equal(toasts[0]?.unsaved, "open");
    assert.equal(toasts[0]?.lostChange, false);
  });

  test("the toast's Reload leaves as a stale tab, with a notice", () => {
    const { guard, leaves, notices, state, toasts } = onShared();
    state.unsaved = "typed";
    state.path = "/objects/companies/rec_1";
    guard.onError(staleWorkspaceError(), WRITE);
    toasts[0]?.reload();
    assert.deepEqual(leaves, ["home"]);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.lostChange, false);
  });

  test("other CONFLICTs and errors never leave", () => {
    const { guard, leaves, toasts } = onShared();
    guard.onError(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' }), WRITE);
    guard.onError(new ORPCError("NOT_FOUND"), READ);
    guard.onError(new Error("Failed to fetch"), READ);
    assert.deepEqual(leaves, []);
    assert.deepEqual(toasts, []);
    assert.equal(guard.isStale(), false);
  });

  test("from a workspace's own page the tab goes home instead of reloading", () => {
    const { guard, leaves, state } = onShared();
    state.path = "/settings/data-sources/ds_1";
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["home"]);
  });
});

describe("a stale tab answered again", () => {
  test("is current: the toast goes, and a stale refusal later leaves again", async () => {
    const { dismissals, guard, leaves, state, toasts } = onShared();
    state.unsaved = "typed";
    guard.onError(staleWorkspaceError(), WRITE);
    assert.equal(toasts.length, 1);
    // The other tab switched back: the next call is answered.
    assert.equal(await outcome(guard.hold(send)), "sent");
    assert.equal(guard.isStale(), false);
    assert.equal(dismissals(), 1);
    assert.equal(await outcome(guard.hold(send)), "sent");
    assert.equal(dismissals(), 1);
    state.unsaved = null;
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["reload"]);
  });

  test("not by a call sent before the refusal, answered after it", async () => {
    const { dismissals, guard, state } = onShared();
    state.unsaved = "typed";
    const early = pendingCall();
    const answered = guard.hold(early.send);
    guard.onError(staleWorkspaceError(), READ);
    early.answer("answer");
    await answered;
    assert.equal(guard.isStale(), true);
    assert.equal(dismissals(), 0);
  });

  test("not by a call that named no workspace", async () => {
    const { dismissals, guard, state } = harness();
    state.unsaved = "typed";
    // Never refused as stale without a workspace; nothing to clear either.
    guard.onError(staleWorkspaceError(), READ);
    await guard.hold(send);
    assert.equal(guard.isStale(), false);
    assert.equal(dismissals(), 0);
  });
});

describe("calls while leaving", () => {
  test("are held, then fail as stale after RELOAD_HOLD_MS, and calls go out again", async () => {
    const { clock, guard } = onShared();
    guard.onError(staleWorkspaceError(), READ);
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
    const { clock, guard, leaves, toasts } = onShared();
    guard.onError(staleWorkspaceError(), READ);
    const held = outcome(guard.hold(send));
    guard.onPageShow(false);
    assert.equal(clock.pending(), 1);
    guard.onPageShow(true);
    assert.equal(await held, "stale");
    assert.equal(clock.pending(), 0);
    // Calls go out again, and are still refused: already left once, it stays, and says so.
    assert.equal(await outcome(guard.hold(refused)), "stale");
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(toasts.length, 1);
    assert.equal(guard.isStale(), true);
  });
});

describe("expectLeave (the tab opens another workspace itself)", () => {
  test("a stale refusal neither leaves nor saves a notice nor toasts", () => {
    const { guard, leaves, notices, state, toasts } = onShared();
    state.path = "/objects/companies";
    guard.expectLeave();
    guard.onError(staleWorkspaceError(), READ);
    guard.onError(staleWorkspaceError(), WRITE);
    assert.deepEqual(leaves, []);
    assert.deepEqual(notices, []);
    assert.deepEqual(toasts, []);
    assert.equal(guard.isStale(), false);
  });

  test("calls are held until the page is replaced; recheck and remember wait too", () => {
    const { clock, guard, leaves } = onShared();
    guard.expectLeave();
    let settled = false;
    void outcome(guard.hold(send)).then(() => {
      settled = true;
    });
    let checks = 0;
    guard.recheck(() => {
      checks += 1;
    });
    guard.remember("ws-own");
    assert.equal(checks, 0);
    assert.equal(clock.pending(), 1);
    assert.equal(settled, false);
    assert.deepEqual(leaves, []);
  });

  test("cancel sends the held calls and restores normal behaviour", async () => {
    const { clock, guard, leaves, notices } = onShared();
    const cancel = guard.expectLeave();
    const held = outcome(guard.hold(send));
    cancel();
    assert.equal(await held, "sent");
    assert.equal(clock.pending(), 0);
    // Cancelling again changes nothing.
    cancel();
    assert.equal(await outcome(guard.hold(send)), "sent");
    guard.onError(staleWorkspaceError(), WRITE);
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(notices[0]?.lostChange, true);
  });

  test("a page that isn't replaced in time stays, and a refusal then toasts", async () => {
    const { clock, guard, leaves, toasts } = onShared();
    guard.expectLeave();
    const held = outcome(guard.hold(send));
    clock.advance(RELOAD_HOLD_MS);
    assert.equal(await held, "stale");
    // The navigation may still be loading: reloading here would cancel it.
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, []);
    assert.equal(toasts.length, 1);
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
    const { guard, leaves, notices } = onShared();
    guard.remember("ws-own");
    assert.deepEqual(leaves, ["reload"]);
    assert.equal(notices[0]?.fromWorkspaceId, "ws-shared");
    assert.equal(notices[0]?.lostChange, false);
    assert.equal(guard.isStale(), true);
  });

  test("not while already leaving", () => {
    const { guard, leaves } = onShared();
    guard.onError(staleWorkspaceError(), READ);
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

describe("forget (the tab left the app)", () => {
  test("a recheck sends nothing, and a stale error doesn't leave", () => {
    const { guard, leaves, toasts } = onShared();
    guard.forget();
    assert.equal(guard.workspaceId(), null);
    let checks = 0;
    guard.recheck(() => {
      checks += 1;
    });
    assert.equal(checks, 0);
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, []);
    assert.deepEqual(toasts, []);
  });

  test("ends a leave under way: held calls go out, and the tab is adopted cleanly back in the app", async () => {
    const { clock, guard, leaves, toasts } = onShared();
    guard.expectLeave();
    const held = outcome(guard.hold(send));
    guard.forget();
    assert.equal(await held, "sent");
    assert.equal(clock.pending(), 0);
    assert.equal(await outcome(guard.hold(send)), "sent");
    guard.remember("ws-own");
    guard.onError(staleWorkspaceError(), READ);
    assert.deepEqual(leaves, ["reload"]);
    assert.deepEqual(toasts, []);
  });

  test("clears a stale tab and its toast; back in the app, the page's workspace is adopted", () => {
    const { dismissals, guard, leaves, state } = onShared();
    state.unsaved = "typed";
    guard.onError(staleWorkspaceError(), READ);
    guard.forget();
    assert.equal(guard.isStale(), false);
    assert.equal(dismissals(), 1);
    guard.remember("ws-own");
    assert.equal(guard.workspaceId(), "ws-own");
    assert.deepEqual(leaves, []);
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
    guard.onError(staleWorkspaceError(), READ);
    clock.advance(1);
    let checks = 0;
    guard.recheck(() => {
      checks += 1;
    });
    assert.equal(checks, 0);
  });
});

describe("leaveTargetFor", () => {
  test("a workspace's own pages go home: every object's, and the settings detail pages", () => {
    for (const path of [
      "/objects/projects",
      "/objects/companies",
      "/objects/companies/",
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
      "/objects",
      "/objects/",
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
