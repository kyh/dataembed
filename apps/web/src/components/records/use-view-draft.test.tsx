import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { act, useEffect, useRef } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type { RowHeight, View } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { useDebouncedCallback } from "@repo/datagrid/hooks/use-debounced-callback";

import { useViewDraft } from "./use-view-draft";

const DEBOUNCE_MS = 10;
/** Past the quiet period `useViewDraft` gives a change. */
const QUIET_PERIOD_OVER_MS = 700;

const view: View = {
  config: emptyViewConfig(),
  id: "view",
  name: "All",
  objectId: "object",
  personal: false,
  position: 0,
  saveTurn: null,
  type: "table",
  typeState: "available",
};

const saveOf = z.object({
  json: z.object({
    config: z.object({ rowHeight: z.string() }),
    saveTurn: z.object({ draft: z.string(), turn: z.number() }),
  }),
});

interface Controls {
  /** Changes the view through a debounce, as a filter's value reaches the draft. */
  debounced: (rowHeight: RowHeight) => void;
  /** How often the debounce called on. */
  debouncedCalls: () => number;
  update: (rowHeight: RowHeight) => void;
}

const Debounced = ({
  onControls,
  update,
}: {
  onControls: (controls: Controls) => void;
  update: Controls["update"];
}) => {
  const calls = useRef(0);
  const debounced = useDebouncedCallback((rowHeight: RowHeight) => {
    calls.current += 1;
    update(rowHeight);
  }, DEBOUNCE_MS);
  useEffect(() => {
    onControls({ debounced, debouncedCalls: () => calls.current, update });
  });
  return null;
};

/** A view, and once `menuOpen` the menu its filter sits in: opened later, it listens later. */
const Page = ({
  menuOpen,
  onControls,
}: {
  menuOpen: boolean;
  onControls: (controls: Controls) => void;
}) => {
  const { update } = useViewDraft(view, []);
  return menuOpen ? (
    <Debounced
      onControls={onControls}
      update={(rowHeight) => update((config) => ({ ...config, rowHeight }))}
    />
  ) : null;
};

/**
 * A view open in a page: what its saves sent, and with what. Each is answered at once, or when
 * `answered` says so.
 */
const openView = async (
  t: TestContext,
  answered: () => Promise<null> = () => Promise.resolve(null),
) => {
  const sent: { keepalive: boolean | undefined; rowHeight: string }[] = [];
  const turns: z.infer<typeof saveOf>["json"]["saveTurn"][] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, { body, keepalive }: RequestInit) => {
    const { json } = saveOf.parse(JSON.parse(String(body)));
    sent.push({ keepalive, rowHeight: json.config.rowHeight });
    turns.push(json.saveTurn);
    await answered();
    return Response.json({ json: { view } });
  });
  // A settled mutation's collection timer would otherwise keep the process up for minutes.
  const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: 0 } } });
  const { promise: opened, resolve: onControls } = Promise.withResolvers<Controls>();
  const tree = (menuOpen: boolean) => (
    <QueryClientProvider client={queryClient}>
      <Page menuOpen={menuOpen} onControls={onControls} />
    </QueryClientProvider>
  );
  const { render, unmount } = await mount(tree(false));
  await render(tree(true));
  const controls = await opened;
  return { ...controls, sent, turns, unmount };
};

const pageHide = () => window.dispatchEvent(new Event("pagehide"));

/** Has the page say it is hidden. */
const hide = (t: TestContext) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  t.after(() => Reflect.deleteProperty(document, "visibilityState"));
  document.dispatchEvent(new Event("visibilitychange"));
};

const waited = (ms: number) =>
  act(async () => {
    await sleep(ms);
  });

/** An answer that never comes: the network failed. */
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

/** A view with a save of `tall` out and unanswered, and a change to `medium` after it. */
const withSaveUnanswered = async (t: TestContext) => {
  const { promise: answer, resolve } = Promise.withResolvers<null>();
  const opened = await openView(t, () => answer);
  await settled(() => opened.update("tall"));
  await waited(QUIET_PERIOD_OVER_MS);
  await settled(() => opened.update("medium"));
  return { ...opened, release: () => resolve(null) };
};

describe("useViewDraft", () => {
  test("saves a change after its quiet period, in a save that outlives the page", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    assert.deepEqual(sent, [], "not yet");
    await waited(QUIET_PERIOD_OVER_MS);
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await unmount();
  });

  test("numbers its saves under one name, for the server to keep them in order", async (t) => {
    const { release, turns, unmount } = await withSaveUnanswered(t);
    await settled(pageHide);
    const [first, second] = turns;
    assert.ok(first && second, "both saves left");
    assert.equal(second.draft, first.draft);
    assert.deepEqual([first.turn, second.turn], [1, 2]);
    await settled(release);
    await unmount();
  });

  test("another draft saves under another name, as turns only order one draft's", async (t) => {
    const one = await openView(t);
    await settled(() => one.update("tall"));
    await one.unmount();
    t.mock.restoreAll();
    const other = await openView(t);
    await settled(() => other.update("medium"));
    await other.unmount();
    assert.notEqual(one.turns[0]?.draft, other.turns[0]?.draft);
  });

  test("on pagehide, sends a change in its quiet period to outlive the page", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await settled(pageHide);
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await unmount();
  });

  test("on being hidden, does the same, as a phone may fire nothing more", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await settled(() => hide(t));
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await unmount();
  });

  test("on coming back into view, sends nothing", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await settled(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.deepEqual(sent, []);
    await unmount();
  });

  test("on both events, as most pages fire, sends once", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await settled(() => {
      pageHide();
      hide(t);
    });
    assert.equal(sent.length, 1);
    await unmount();
  });

  test("on unmounting, sends a change in its quiet period at once", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await unmount();
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
  });

  test("on unmounting, a change waits its turn, as nothing cancels the save before it", async (t) => {
    const { release, sent, unmount } = await withSaveUnanswered(t);
    await unmount();
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await settled(release);
    assert.deepEqual(sent, [
      { keepalive: true, rowHeight: "tall" },
      { keepalive: true, rowHeight: "medium" },
    ]);
  });

  test("after unmounting, still hears the page go while a change waits its turn", async (t) => {
    const { release, sent, unmount } = await withSaveUnanswered(t);
    await unmount();
    await settled(pageHide);
    assert.deepEqual(sent, [
      { keepalive: true, rowHeight: "tall" },
      { keepalive: true, rowHeight: "medium" },
    ]);
    await settled(release);
  });

  test("a save that failed before the view went stays failed, whatever the page does", async (t) => {
    const { sent, unmount, update } = await openView(t, offline);
    await settled(() => update("tall"));
    await waited(QUIET_PERIOD_OVER_MS);
    await unmount();
    await settled(pageHide);
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
  });

  test("a save that failed on the view on screen goes no further either", async (t) => {
    const { sent, unmount, update } = await openView(t, offline);
    await settled(() => update("tall"));
    await waited(QUIET_PERIOD_OVER_MS);
    await settled(() => hide(t));
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await unmount();
  });

  test("stops hearing the page once the last save settled", async (t) => {
    const added = t.mock.method(window, "addEventListener");
    const removed = t.mock.method(window, "removeEventListener");
    const hears = (calls: typeof added.mock.calls | typeof removed.mock.calls) =>
      calls.filter(({ arguments: [type] }) => type === "pagehide").length;

    const { release, unmount } = await withSaveUnanswered(t);
    await unmount();
    assert.equal(hears(added.mock.calls) - hears(removed.mock.calls), 1, "the draft's listener");
    await settled(release);
    await waited(0);
    assert.equal(hears(added.mock.calls) - hears(removed.mock.calls), 0);
  });

  test("stops hearing the page once a failed save is over too", async (t) => {
    const added = t.mock.method(window, "addEventListener");
    const removed = t.mock.method(window, "removeEventListener");
    const hears = (calls: typeof added.mock.calls | typeof removed.mock.calls) =>
      calls.filter(({ arguments: [type] }) => type === "pagehide").length;

    const { promise: cancelled, reject: cancel } = Promise.withResolvers<null>();
    const { unmount, update } = await openView(t, () => cancelled);
    await settled(() => update("tall"));
    await unmount();
    assert.equal(hears(added.mock.calls) - hears(removed.mock.calls), 1, "the draft's listener");
    await settled(() => cancel(new TypeError("Failed to fetch")));
    await waited(5);
    assert.equal(hears(added.mock.calls) - hears(removed.mock.calls), 0);
  });
});

describe("useDebouncedCallback, on page exit", () => {
  test("reaches the draft before the draft goes, on the one event a page may fire", async (t) => {
    const { debounced, sent, unmount } = await openView(t);
    await settled(() => debounced("tall"));
    await settled(pageHide);
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
    await unmount();
  });

  test("calls once, and not again when its delay is up", async (t) => {
    const { debounced, debouncedCalls, sent, unmount } = await openView(t);
    await settled(() => debounced("tall"));
    await settled(pageHide);
    await waited(DEBOUNCE_MS * 3);
    assert.equal(debouncedCalls(), 1);
    assert.equal(sent.length, 1);
    await unmount();
  });

  test("calls with the latest arguments, on its own after the delay", async (t) => {
    const { debounced, sent, unmount } = await openView(t);
    await settled(() => {
      debounced("medium");
      debounced("tall");
    });
    await waited(QUIET_PERIOD_OVER_MS);
    assert.deepEqual(
      sent.map(({ rowHeight }) => rowHeight),
      ["tall"],
    );
    await unmount();
  });
});
