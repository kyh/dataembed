import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { FrameBody } from "@repo/contract/plugin/frame-bridge";
import { FRAME_CONNECT, frameDocument } from "@repo/contract/plugin/frame-bridge";
import type { SpecContext } from "@repo/contract/plugin/ui-spec";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";

import type { PeekedRecord } from "@/components/record/record-peek-stack";
import { RecordPeekContext } from "@/components/record/use-record-peek";

import type { FrameWindow } from "./frame-bridge-host";
import { FramePanel, themeTokensOf } from "./frame-panel";

const WORKSPACE = "workspace";
const BODY: FrameBody = { calls: [], html: "<p>Hi</p>", kind: "frame" };
const COMPANY: SpecContext = { object: "companies", recordId: "7" };
const PERSON: SpecContext = { object: "people", recordId: "9" };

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

/** The panel on a page, inside the record peek's provider when `peek` stands for it. */
const mountPanel = async (
  t: TestContext,
  context: SpecContext | null,
  body: FrameBody = BODY,
  peek: ((record: PeekedRecord) => void) | null = null,
) => {
  const navigated: string[] = [];
  const queryClient = new QueryClient();
  const host = fakeHost({ navigate: (href) => navigated.push(href), slug: WORKSPACE });
  const panel = (
    next: SpecContext | null,
    nextBody: FrameBody = body,
    title = "Pipeline",
  ): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={host}>
        <RecordPeekContext value={peek}>
          <FramePanel body={nextBody} context={next} title={title} />
        </RecordPeekContext>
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
  };
};

/** What the panel tells the frame of `context`, with the theme as the page has it now. */
const contextMessage = (context: SpecContext) => ({
  context,
  themeTokens: themeTokensOf(getComputedStyle(document.documentElement)),
  type: "context",
});

/** Loads the iframe as a browser does, with `frame` as its window: the frame's end of the bridge. */
const connect = async (iframe: HTMLIFrameElement) => {
  const ports: MessagePort[] = [];
  const frame: FrameWindow = {
    postMessage: (message, targetOrigin, transfer) => {
      assert.deepEqual([message, targetOrigin], [{ type: FRAME_CONNECT }, "*"]);
      ports.push(...transfer);
    },
  };
  Object.defineProperty(iframe, "contentWindow", { configurable: true, value: frame });
  await settled(() => iframe.dispatchEvent(new Event("load")));
  const [port] = ports;
  assert.ok(port, "the first load gets the port");
  const inbox: JsonValue[] = [];
  port.addEventListener("message", (event: MessageEvent<JsonValue>) => inbox.push(event.data));
  port.start();
  return { inbox, port };
};

describe("a frame panel", () => {
  test("sandboxes the author's document to scripts alone, the policy first", async (t) => {
    const { iframe } = await mountPanel(t, COMPANY);
    assert.equal(iframe.getAttribute("sandbox"), "allow-scripts");
    assert.equal(iframe.getAttribute("allow"), "");
    assert.equal(iframe.getAttribute("srcdoc"), frameDocument(BODY.html));
    assert.equal(iframe.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(iframe.getAttribute("title"), "Pipeline");
    assert.equal(iframe.getAttribute("src"), null);
  });

  test("connects on load, with the context, and keeps the frame on the panel's page", async (t) => {
    const viewer = viewerOnPage(t);
    const { iframe, navigated, rerender } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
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
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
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

  test("opens a record in the peek, as its link would, where the page has one", async (t) => {
    const viewer = viewerOnPage(t);
    const peeked: PeekedRecord[] = [];
    const { iframe, navigated } = await mountPanel(t, COMPANY, BODY, (record) => {
      peeked.push(record);
    });
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
    await settledUntil(() => inbox.length > 0);
    viewer.focused = iframe;
    viewer.isActive = true;
    port.postMessage({ object: "people", recordId: "7", type: "openRecord" });
    await settledUntil(() => peeked.length > 0);
    assert.deepEqual(peeked, [{ object: "people", recordId: "7" }]);
    assert.deepEqual(navigated, [], "the page stays");
  });

  test("keeps the bridge when only the title changes", async (t) => {
    const { iframe, iframeNow, rerender } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);

    await rerender(COMPANY, BODY, "Pipeline renamed");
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
    const { iframe } = await mountPanel(t, COMPANY, { ...BODY, calls: ["records.update"] });
    const { inbox, port } = await connect(iframe);
    t.after(() => {
      port.close();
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
    await settled(() => alertDialog.open("Something else?", { action: { label: "OK" } }));
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [declined(1)], "another dialog took its place");

    await update(2);
    await settled(() => {
      const view = alertDialog.getSnapshot();
      assert.ok(view.kind === "asking");
      view.cancel();
    });
    await settledUntil(() => inbox.length > 0);
    assert.deepEqual(inbox.splice(0), [declined(2)], "asked again, not left waiting");
  });

  test("keeps the bridge across a render of equal calls, and loads new calls afresh", async (t) => {
    const { iframe, iframeNow, rerender } = await mountPanel(t, COMPANY);
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);

    await rerender(COMPANY, { ...BODY, calls: [...BODY.calls] });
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
    assert.equal(iframeNow(), iframe);

    await rerender(COMPANY, { ...BODY, calls: ["records.list"] });
    assert.notEqual(iframeNow(), iframe, "a document is loaded with the calls it may make");
  });

  test("tells the frame when the viewer's theme switches", async (t) => {
    const { iframe } = await mountPanel(t, null);
    const { inbox, port } = await connect(iframe);
    t.after(() => {
      port.close();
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
    const { inbox, port } = await connect(iframe);
    t.after(() => port.close());
    await settledUntil(() => inbox.length > 0);
    inbox.splice(0);
    await settled(() => iframe.dispatchEvent(new Event("load")));
    port.postMessage({ height: 500, type: "resize" });
    await settled();
    assert.notEqual(iframe.style.height, "500px");
    assert.equal(container.querySelector("iframe"), null);
    assert.match(container.textContent ?? "", /Pipeline stopped: it tried to load another page/u);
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
