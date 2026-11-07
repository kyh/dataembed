import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { act, useEffect } from "react";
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
  type: "table",
  typeState: "available",
};

const saveOf = z.object({ json: z.object({ config: z.object({ rowHeight: z.string() }) }) });

interface Controls {
  /** Changes the view through a debounce, as a filter's value reaches the draft. */
  debounced: (rowHeight: RowHeight) => void;
  update: (rowHeight: RowHeight) => void;
}

const Debounced = ({
  onControls,
  update,
}: {
  onControls: (controls: Controls) => void;
  update: Controls["update"];
}) => {
  const debounced = useDebouncedCallback(update, DEBOUNCE_MS);
  useEffect(() => {
    onControls({ debounced, update });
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

/** A view open in a page, every save answered at once: what they sent, and with what. */
const openView = async (t: TestContext) => {
  const sent: { keepalive: boolean | undefined; rowHeight: string }[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, { body, keepalive }: RequestInit) => {
    const { json } = saveOf.parse(JSON.parse(String(body)));
    sent.push({ keepalive, rowHeight: json.config.rowHeight });
    return Promise.resolve(Response.json({ json: { view } }));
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
  return { ...controls, sent, unmount };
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

describe("useViewDraft", () => {
  test("saves a change after its quiet period, in a save that dies with the page", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    assert.deepEqual(sent, [], "not yet");
    await waited(QUIET_PERIOD_OVER_MS);
    assert.deepEqual(sent, [{ keepalive: undefined, rowHeight: "tall" }]);
    await unmount();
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

  test("on unmounting, sends to outlive the page, as nothing here hears it go after", async (t) => {
    const { sent, unmount, update } = await openView(t);
    await settled(() => update("tall"));
    await unmount();
    assert.deepEqual(sent, [{ keepalive: true, rowHeight: "tall" }]);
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
    const { debounced, sent, unmount } = await openView(t);
    await settled(() => debounced("tall"));
    await settled(pageHide);
    await waited(DEBOUNCE_MS * 3);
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
