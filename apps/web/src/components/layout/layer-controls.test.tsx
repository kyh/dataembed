import { settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import type { ServerResponse } from "node:http";
import type { TestContext } from "node:test";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type { ActivityEntry, ActivityPage } from "@repo/contract/activity/activity-schema";
import type {
  Layout,
  LayoutContributionInfo,
  LayoutDoc,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
import { EMPTY_LAYOUT_DOC } from "@repo/contract/layout/layout-schema";
import { keepOptions, resolveLayout } from "@repo/contract/layout/resolve-layout";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { LayoutEditorProvider, LayoutEditorToolbar, useLayoutEditor } from "./layout-editor";
import type { LayoutEditor } from "./layout-editor";
import { Slot } from "./slot";

/** The layer controls of a page in edit mode: each section's for everyone, the toolbar's Undo. */

const ONE = "test/one";
const TWO = "test/two";
const workspace = "acme-k3x9q0";
const HOME: LayoutTarget = { surface: "home" };

const section = (id: string, title: string): LayoutContributionInfo => ({
  default: { order: 10, placed: true, slot: "home.main" },
  description: null,
  icon: "list",
  id,
  optionsSchema: null,
  plugin: { id: "test", name: "Test", origin: "bundled", tier: "core" },
  rank: 3,
  state: "available",
  title,
});

/** The home page of One and Two, with the viewer's (`me`) and everyone's changes resolved. */
const homeWith = (me: LayoutDoc, everyone: LayoutDoc): Layout => {
  const contributions = [section(ONE, "One"), section(TWO, "Two")];
  return {
    contributions,
    layers: {
      everyone: { customized: everyone !== EMPTY_LAYOUT_DOC, doc: everyone },
      me: { customized: me !== EMPTY_LAYOUT_DOC, doc: me },
    },
    object: null,
    surface: "home",
    ...resolveLayout({
      contributions,
      layers: { everyone, me },
      parseOptions: keepOptions,
      surface: "home",
    }),
  };
};

/** The viewer hid One for themselves; everyone's layout hides Two. */
const CHANGED = homeWith(
  { items: { [ONE]: { hidden: true } }, order: {} },
  { items: { [TWO]: { hidden: true } }, order: {} },
);

const OWNER: WorkspaceSummary = {
  dataSourceCount: 0,
  objectCount: 0,
  workspace: { id: "w1", name: "Acme", role: "owner", slug: "acme" },
};
const MEMBER: WorkspaceSummary = { ...OWNER, workspace: { ...OWNER.workspace, role: "member" } };

type LayerEntry = Extract<ActivityEntry, { kind: "layer_updated" }>;

/** A change to a layer as the feed lists it: the viewer's own to the home page, unless told. */
const layerChange = (
  id: string,
  change: Partial<Pick<LayerEntry, "audience" | "revertsId" | "target" | "undo">> = {},
): LayerEntry => ({
  actor: { id: "u1", name: "Owen", type: "user" },
  after: {},
  agentSessionId: null,
  audience: "me",
  before: {},
  createdAt: "2026-11-08T09:00:00.000Z",
  id,
  kind: "layer_updated",
  objectId: null,
  objectLabel: null,
  recordId: null,
  revertedBy: null,
  revertsId: null,
  target: { kind: "home" },
  undo: { undoable: true },
  viewName: null,
  ...change,
});

/** What the toolbar's Undo reads: the latest layer changes. */
const activityKey = orpc.activity.list.queryKey({
  input: { kinds: ["layer_updated"], limit: 50, object: undefined, workspace },
});

const rpcSchema = z.object({ json: z.unknown() });

/** What the server answers: a layout, the feed, or a write's entries with the layout. */
type Answer = ActivityPage | { activityIds: string[]; layout?: Layout } | { layout: Layout };

/** Sends a procedure's answer as the RPC protocol does. */
const answer = (response: ServerResponse, json: Answer) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ json, meta: [] }));
};

/** Clicks an element, as a person would, and waits for what that set off. */
const click = (element: Element | null | undefined) =>
  settled(() => {
    assert.ok(element instanceof HTMLElement, "the element to click");
    element.click();
  });

/** The items of the open menu (it portals into the document's body). */
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];

/**
 * A server answering reads with `layout` (and the feed with nothing), and every write at once:
 * the procedure and input of each write that reached it, in order.
 */
const serve = async (t: TestContext, layout: Layout) => {
  const writes: { input: unknown; procedure: string }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      const procedure = (request.url ?? "").split("/").slice(-2).join(".");
      switch (procedure) {
        case "layouts.get": {
          answer(response, { layout });
          return;
        }
        case "activity.list": {
          answer(response, { entries: [], nextCursor: null });
          return;
        }
        default: {
          writes.push({ input: rpcSchema.parse(JSON.parse(body)).json, procedure });
          answer(response, { activityIds: [], layout });
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  window.location.assign(`http://127.0.0.1:${port}`);
  return { writes };
};

const Page = ({ onEditor }: { onEditor: (editor: LayoutEditor) => void }) => {
  const editor = useLayoutEditor(HOME, keepOptions);
  useEffect(() => {
    onEditor(editor);
  });
  return (
    <LayoutEditorProvider editor={editor}>
      <LayoutEditorToolbar />
      <Slot context={{}} slot="home.main" />
    </LayoutEditorProvider>
  );
};

/** The home page in edit mode for `summary`'s viewer, in the document (menus portal into it). */
const editHome = async (
  t: TestContext,
  { activity = [], summary = OWNER }: { activity?: ActivityEntry[]; summary?: WorkspaceSummary },
) => {
  const server = await serve(t, CHANGED);
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({
    ...defaults,
    mutations: { gcTime: Infinity, retry: false },
    queries: { ...defaults.queries, staleTime: Infinity },
  });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: { ...HOME, workspace } }), {
    layout: CHANGED,
  });
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), summary);
  queryClient.setQueryData(activityKey, { entries: activity, nextCursor: null });

  let editor: LayoutEditor | null = null;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await settled(() => root.unmount());
    container.remove();
    queryClient.clear();
  });
  await settled(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSlug value={workspace}>
          <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
            <Page
              onEditor={(latest) => {
                editor = latest;
              }}
            />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    ),
  );
  await settled(() => {
    assert.ok(editor);
    editor.dispatch({ type: "start" });
  });

  return {
    ...server,
    /** Waits for the reads a write refreshes, so none is cut off when the test ends. */
    idle: () => settledUntil(() => queryClient.isFetching() === 0),
    /** Opens a section's menu: the text of its items. */
    openMenu: async (title: string) => {
      await click(container.querySelector(`button[aria-label="${title} options"]`));
      return menuItems().map((item) => item.textContent);
    },
    /** Picks an item of the open menu by its text. */
    pick: (text: string) => click(menuItems().find((item) => item.textContent === text)),
    /** The page's Undo button. */
    undoButton: () => {
      const found = [...container.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === "Undo",
      );
      assert.ok(found, "the toolbar's Undo");
      return found;
    },
  };
};

describe("a page's layer controls in edit mode", () => {
  test("a section's menu saves the viewer's change to it for everyone, or resets everyone's", async (t) => {
    const page = await editHome(t, {});
    const ones = await page.openMenu("One");
    assert.ok(ones.includes("Reset this section"));
    assert.ok(ones.includes("Save for everyone"));
    assert.ok(!ones.includes("Reset for everyone"), "everyone's layout leaves One alone");
    await page.pick("Save for everyone");
    await settledUntil(() => page.writes.length === 1);
    assert.deepEqual(page.writes, [
      {
        input: { promote: [ONE], surface: "home", workspace },
        procedure: "layouts.saveForEveryone",
      },
    ]);

    const twos = await page.openMenu("Two");
    assert.ok(twos.includes("Reset for everyone"));
    assert.ok(!twos.includes("Save for everyone"), "the viewer changed nothing of Two");
    assert.ok(!twos.includes("Reset this section"));
    await page.pick("Reset for everyone");
    await settledUntil(() => page.writes.length === 2);
    assert.deepEqual(page.writes[1], {
      input: { ops: [{ id: TWO, op: "reset" }], surface: "home", workspace },
      procedure: "layouts.saveForEveryone",
    });
    await page.idle();
  });

  test("a member's section menu has nothing for everyone", async (t) => {
    const page = await editHome(t, { summary: MEMBER });
    const ones = await page.openMenu("One");
    assert.ok(ones.includes("Reset this section"));
    assert.ok(!ones.includes("Save for everyone"));
    assert.ok(!ones.includes("Reset for everyone"));
  });

  test("Undo undoes the viewer's latest change to the page, passing over undos and others'", async (t) => {
    const page = await editHome(t, {
      activity: [
        layerChange("undo-entry", { revertsId: "older" }),
        layerChange("sidebar", { target: { kind: "shell" } }),
        layerChange("everyones", { audience: "everyone" }),
        layerChange("refused", { undo: { reason: "Changed since.", undoable: false } }),
        layerChange("latest-mine"),
        layerChange("older"),
      ],
    });
    assert.equal(page.undoButton().disabled, false);
    await click(page.undoButton());
    await settledUntil(() => page.writes.length === 1);
    assert.deepEqual(page.writes, [
      { input: { activityIds: ["latest-mine"], workspace }, procedure: "activity.undo" },
    ]);
    await page.idle();
  });

  test("Undo is disabled while the viewer has no change to the page to undo", async (t) => {
    const page = await editHome(t, {
      activity: [layerChange("sidebar", { target: { kind: "shell" } })],
    });
    assert.equal(page.undoButton().disabled, true);
  });
});
