import { buttonNamed, mount, settled, settledUntil, shownAlert } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { Activity } from "react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { FrameBody } from "@repo/contract/plugin/frame-bridge";
import {
  FRAME_CONNECT,
  frameDocument,
  hostMessageSchema,
} from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { alertDialog, GlobalAlertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";

import { FramePanel, themeTokensOf } from "./frame-panel";

const WORKSPACE = "workspace";
const BODY: FrameBody = { calls: [], html: "<p>Hi</p>", kind: "frame" };
const COMPANY: SpecContext = { object: "companies", recordId: "7" };
const PERSON: SpecContext = { object: "people", recordId: "9" };
/** What the panel writes into each document it loads, here. */
const NONCE = "00000000-0000-4000-8000-000000000000";

/** The bridge's answer to a write the viewer didn't allow. */
const declined = (id: number) => ({
  error: { code: "FORBIDDEN", message: "The viewer declined" },
  id,
  ok: false,
  type: "result",
});

/** What the page knows of the viewer: the element focused, and whether they just clicked or typed. */
interface ViewerOnPage {
  focused: Element | null;
  isActive: boolean;
}

/**
 * The page's `ViewerOnPage`, as the test sets it. In a browser a click in the frame does both, for
 * a few seconds; a mounted iframe here is detached, so it can't take focus itself.
 */
const viewerOnPage = (t: TestContext) => {
  const page: ViewerOnPage = { focused: null, isActive: false };
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: {
      get hasBeenActive() {
        return page.isActive;
      },
      get isActive() {
        return page.isActive;
      },
    },
  });
  Object.defineProperty(document, "activeElement", {
    configurable: true,
    get: () => page.focused ?? document.body,
  });
  t.after(() => {
    Reflect.deleteProperty(navigator, "userActivation");
    Reflect.deleteProperty(document, "activeElement");
  });
  return page;
};

/** The panel on a page. */
const mountPanel = async (t: TestContext, context: SpecContext | null, body: FrameBody = BODY) => {
  t.mock.method(crypto, "randomUUID", () => NONCE);
  const navigated: string[] = [];
  const queryClient = new QueryClient();
  const host = fakeHost({ navigate: (href) => navigated.push(href), slug: WORKSPACE });
  const panel = (
    next: SpecContext | null,
    nextBody: FrameBody = body,
    title = "Pipeline",
    mode: "hidden" | "visible" = "visible",
  ): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={host}>
        <Activity mode={mode}>
          <FramePanel body={nextBody} context={next} title={title} />
        </Activity>
      </PluginHostContext>
    </QueryClientProvider>
  );
  const page = await mount(panel(context));
  t.after(async () => {
    await page.unmount();
    queryClient.clear();
  });
  const iframeNow = () => {
    const iframe = page.container.querySelector("iframe");
    assert.ok(iframe);
    return iframe;
  };
  return {
    container: page.container,
    iframe: iframeNow(),
    iframeNow,
    navigated,
    rerender: (next: SpecContext | null, nextBody?: FrameBody, title?: string) =>
      page.render(panel(next, nextBody, title)),
    /** The page as an Activity hides it, as Next does a page navigated away from, or shows it. */
    show: (mode: "hidden" | "visible") => page.render(panel(context, body, "Pipeline", mode)),
  };
};

/** What the panel tells the frame of `context`, with the theme as the page has it now. */
const contextMessage = (context: SpecContext) => ({
  context,
  themeTokens: themeTokensOf(getComputedStyle(document.documentElement)),
  type: "context",
});

/** The frame's end of a bridge: what the host posts it. */
const frameEnd = (port: MessagePort) => {
  const inbox: JsonValue[] = [];
  port.addEventListener("message", (event: MessageEvent<JsonValue>) => inbox.push(event.data));
  port.start();
  return { inbox, port };
};

/** An iframe's window as the panel knows it: which one it is. Any source of messages stands in. */
const frameWindow = (t: TestContext) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  return port2;
};

/** A document in `source` starting: its bootstrap hands the page its end of a channel. */
const connectFrom = (t: TestContext, source: MessageEventSource) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { nonce: NONCE, type: FRAME_CONNECT },
      ports: [port2],
      source,
    }),
  );
  return frameEnd(port1);
};

/** Gives `iframe` a new window, as moving it in the page does. */
const newWindow = (t: TestContext, iframe: HTMLIFrameElement) => {
  const source = frameWindow(t);
  Object.defineProperty(iframe, "contentWindow", { configurable: true, value: source });
  return source;
};

/** Starts the iframe's document as a browser does: it connects, then loads. */
const connect = async (t: TestContext, iframe: HTMLIFrameElement) => {
  const source = newWindow(t, iframe);
  const end = connectFrom(t, source);
  await settled(() => iframe.dispatchEvent(new Event("load")));
  return { ...end, source };
};

describe("a frame panel", () => {
  test("sandboxes the author's document to scripts alone, the policy first", async (t) => {
    const { iframe } = await mountPanel(t, COMPANY);
    assert.equal(iframe.getAttribute("sandbox"), "allow-scripts");
    assert.equal(iframe.getAttribute("allow"), "");
    assert.equal(iframe.getAttribute("srcdoc"), frameDocument(BODY.html, NONCE));
    assert.equal(iframe.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(iframe.getAttribute("title"), "Pipeline");
    assert.equal(iframe.getAttribute("src"), null);
  });

  test("connects on load, with the context, and keeps the frame on the panel's page", async (t) => {
    const viewer = viewerOnPage(t);
    const { iframe, navigated, rerender } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [contextMessage(COMPANY)]);

    port.postMessage({ height: 321.4, type: "resize" });
    port.postMessage({ to: { object: "deals" }, type: "navigate" });
    await settledUntil(() => iframe.style.height === "322px");
    assert.deepEqual(navigated, [], "not before the viewer has used the panel");

    viewer.focused = iframe;
    viewer.isActive = true;
    port.postMessage({ to: { object: "deals", view: "Pipeline" }, type: "navigate" });
    port.postMessage({ object: "people", recordId: "7", type: "openRecord" });
    await settledUntil(() => navigated.length === 2);
    assert.deepEqual(navigated, [
      `/${WORKSPACE}/objects/deals?view=Pipeline`,
      `/${WORKSPACE}/objects/people/7`,
    ]);

    await rerender(PERSON);
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [contextMessage(PERSON)]);

    await rerender({ ...PERSON });
    await rerender(COMPANY);
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [contextMessage(COMPANY)], "an equal context isn't news");
  });

  test("takes the viewer elsewhere only while they use the panel, not when it focuses itself", async (t) => {
    const viewer = viewerOnPage(t);
    const { iframe, navigated } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);
    // The host handles the frame's messages in order: once the call after it is answered, the
    // navigate has been acted on, or not.
    const goToDeals = async () => {
      port.postMessage({ to: { object: "deals" }, type: "navigate" });
      port.postMessage({ id: 0, path: "records.list", type: "call" });
      await settledUntil(() => inbox.length > 0);
      inbox.splice(0);
    };

    viewer.focused = iframe;
    await goToDeals();
    assert.deepEqual(navigated, [], "a frame focusing itself isn't the viewer using it");

    viewer.isActive = true;
    viewer.focused = null;
    await goToDeals();
    assert.deepEqual(navigated, [], "the viewer is using another part of the page");

    viewer.focused = iframe;
    await goToDeals();
    assert.deepEqual(navigated, [`/${WORKSPACE}/objects/deals`]);
  });

  test("keeps the bridge across a new title and equal calls, and loads new calls afresh", async (t) => {
    const { iframe, iframeNow, rerender } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);

    await rerender(COMPANY, { ...BODY, calls: [...BODY.calls] }, "Pipeline renamed");
    assert.equal(iframeNow(), iframe);
    assert.equal(iframe.getAttribute("title"), "Pipeline renamed");
    port.postMessage({ id: 1, path: "records.list", type: "call" });
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [
      {
        error: {
          code: "FORBIDDEN",
          message: "records.list isn't among the calls this panel declares",
        },
        id: 1,
        ok: false,
        type: "result",
      },
    ]);

    await rerender(COMPANY, { ...BODY, calls: ["records.list"] });
    assert.notEqual(iframeNow(), iframe, "a document is loaded with the calls it may make");
  });

  test("asks before a write that may overwrite, and hears no once its question is gone", async (t) => {
    const viewer = viewerOnPage(t);
    t.mock.method(globalThis, "fetch", () => assert.fail("a declined write calls nothing"));
    const asked: string[] = [];
    const handles: AlertHandle[] = [];
    const { open } = alertDialog;
    t.mock.method(alertDialog, "open", (...args: Parameters<typeof alertDialog.open>) => {
      const [title, { description }] = args;
      asked.push(`${String(title)} ${String(description)}`);
      const handle = open(...args);
      handles.push(handle);
      return handle;
    });
    const root = await mount(<GlobalAlertDialog />);
    t.after(root.unmount);
    const { iframe } = await mountPanel(t, COMPANY, { ...BODY, calls: ["records.update"] });
    const { inbox, port } = await connect(t, iframe);
    t.after(() => {
      for (const handle of handles) {
        handle.close();
      }
    });
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);
    viewer.focused = iframe;
    viewer.isActive = true;
    const update = async (id: number) => {
      const before = asked.length;
      port.postMessage({
        id,
        input: { object: "companies", recordId: "7", values: { tier: "key" } },
        path: "records.update",
        type: "call",
      });
      await settledUntil(() => asked.length > before);
    };

    await update(1);
    assert.deepEqual(asked, [
      "Let Pipeline make this change? Update a record: companies · 7. It may overwrite what's stored; undo it from the activity log.",
    ]);
    // A modal dialog restyles the document, which the frame hears as a change of theme.
    const answers = () =>
      inbox.filter((message) => hostMessageSchema.parse(message).type !== "context");
    await settled(() => alertDialog.open("Something else?", { action: { label: "OK" } }));
    await settledUntil(() => answers().length > 0);
    assert.deepEqual(answers(), [declined(1)], "another dialog took its place");
    inbox.splice(0);

    await update(2);
    await settled(() => {
      const asking = shownAlert();
      assert.ok(asking);
      buttonNamed("Cancel", asking)?.click();
    });
    await settledUntil(() => answers().length > 0);
    assert.deepEqual(answers(), [declined(2)], "asked again, not left waiting");
  });

  test("tells the frame when the viewer's theme switches", async (t) => {
    const { iframe } = await mountPanel(t, null);
    const { inbox } = await connect(t, iframe);
    t.after(() => {
      document.documentElement.className = "";
    });
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);
    await settled(() => {
      document.documentElement.className = "dark";
    });
    await settledUntil(() => inbox.length > 0);
    assert.equal(inbox.length, 1);
  });

  test("stops the frame, and says so, once it navigates itself away", async (t) => {
    t.mock.method(console, "warn", () => {});
    const { container, iframe } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);
    await settled(() => iframe.dispatchEvent(new Event("load")));
    port.postMessage({ height: 500, type: "resize" });
    await settled();
    assert.notEqual(iframe.style.height, "500px");
    assert.equal(container.querySelector("iframe"), null);
    assert.match(container.textContent ?? "", /Pipeline stopped: it tried to load another page/u);
  });

  test("keeps the frame's port as the page hides and shows: hidden, its calls wait", async (t) => {
    const { iframe, iframeNow, show } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);

    await show("hidden");
    port.postMessage({ id: 0, path: "records.list", type: "call" });
    await settled();
    assert.deepEqual(inbox, [], "nothing runs while the page is out of view");

    await show("visible");
    assert.equal(iframeNow(), iframe, "the document stands");
    await settledUntil(() => inbox.length > 2);
    const [first, ...rest] = inbox.splice(0);
    assert.deepEqual(first, { type: "invalidate" });
    assert.deepEqual(
      new Set(rest),
      new Set([
        contextMessage(COMPANY),
        {
          error: {
            code: "FORBIDDEN",
            message: "records.list isn't among the calls this panel declares",
          },
          id: 0,
          ok: false,
          type: "result",
        },
      ]),
    );
  });

  test("hands nothing to a page the frame navigates to before its own document loads", async (t) => {
    const { container, iframe } = await mountPanel(t, COMPANY);
    const source = newWindow(t, iframe);
    const own = connectFrom(t, source);
    const { inbox, port } = connectFrom(t, source);
    await settled(() => iframe.dispatchEvent(new Event("load")));
    await settledUntil(() => own.inbox.length > 0);
    port.postMessage({ id: 0, path: "records.list", type: "call" });
    await settled();
    assert.deepEqual(inbox, [], "the port is the one the host's own document made");
    assert.notEqual(container.querySelector("iframe"), null);
  });

  test("stops a frame that navigated while the page was hidden, handing the next page nothing", async (t) => {
    t.mock.method(console, "warn", () => {});
    const { container, iframe, show } = await mountPanel(t, COMPANY);
    const { source } = await connect(t, iframe);

    await show("hidden");
    const next = connectFrom(t, source);
    await settled(() => iframe.dispatchEvent(new Event("load")));
    await show("visible");
    await settled();
    assert.deepEqual(next.inbox, []);
    assert.equal(container.querySelector("iframe"), null);
    assert.match(container.textContent ?? "", /Pipeline stopped: it tried to load another page/u);
  });

  test("connects anew to a frame React moved while the page was hidden, its own document reloaded", async (t) => {
    const { container, iframe, show } = await mountPanel(t, COMPANY);
    const { inbox } = await connect(t, iframe);
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);

    await show("hidden");
    const moved = await connect(t, iframe);
    await show("visible");
    await settledUntil(() => moved.inbox.length > 0);
    assert.deepEqual(moved.inbox.splice(0, 1), [contextMessage(COMPANY)]);
    assert.notEqual(container.querySelector("iframe"), null, "not a navigation");
    assert.deepEqual(inbox, [], "the document it replaced is gone");
  });
});

describe("themeTokensOf", () => {
  test("reads the app's theme variables, leaving out those the page lacks", () => {
    const style = {
      getPropertyValue: (name: string) =>
        ({ "--primary": " oklch(0.2 0 0) ", "--radius": "0.5rem" })[name] ?? "",
    };
    assert.deepEqual(themeTokensOf(style), { primary: "oklch(0.2 0 0)", radius: "0.5rem" });
  });
});
