import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { Activity, useEffect } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type {
  Layout,
  LayoutContributionInfo,
  LayoutOp,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
import { keepOptions, resolveLayout } from "@repo/contract/layout/resolve-layout";
import type { SlotId } from "@repo/contract/plugin/slots";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import type { EditMode } from "./edit-mode";
import type { LayoutEditor } from "./layout-editor";
import { LayoutEditorProvider, LayoutEditorToolbar, useLayoutEditor } from "./layout-editor";
import { Slot } from "./slot";

const ONE = "test/one";
const TWO = "test/two";
const HIDE_ONE: LayoutOp = { id: ONE, op: "hide" };
const HIDE_TWO: LayoutOp = { id: TWO, op: "hide" };

const section = (id: string, title: string, slot: SlotId): LayoutContributionInfo => ({
  default: { order: 10, placed: true, slot },
  description: null,
  icon: "list",
  id,
  optionsSchema: null,
  plugin: { id: "test", name: "Test", origin: "bundled", tier: "core" },
  rank: 3,
  state: "available",
  title,
});

const EMPTY = { customized: false, doc: { items: {}, order: {} } };

/** A page of two sections as the server answers it: nothing changed, resolved. */
const layoutOf = (surface: Layout["surface"], slot: SlotId): Layout => {
  const contributions = [section(ONE, "One", slot), section(TWO, "Two", slot)];
  return {
    contributions,
    layers: { everyone: EMPTY, me: EMPTY },
    object: null,
    surface,
    ...resolveLayout({
      contributions,
      layers: { everyone: EMPTY.doc, me: EMPTY.doc },
      parseOptions: keepOptions,
      surface,
    }),
  };
};

const OWNER: WorkspaceSummary = {
  dataSourceCount: 0,
  objectCount: 0,
  workspace: { id: "w1", name: "Acme", role: "owner", slug: "acme" },
};

const MEMBER: WorkspaceSummary = { ...OWNER, workspace: { ...OWNER.workspace, role: "member" } };

/** The workspace the page is of. */
const workspace = "acme-k3x9q0";
const HOME: LayoutTarget = { surface: "home" };
const SHELL: LayoutTarget = { surface: "shell" };

/** Where a section of `layout` stands: hidden by whom, or shown. */
const hiddenBy = (layout: Layout, id: string) =>
  layout.slots.flatMap((slot) => slot.sections).find((candidate) => candidate.id === id)?.hiddenBy;

const callSchema = z.object({ json: z.object({ ops: z.array(z.unknown()) }) });
const readSchema = z.object({ json: z.object({ surface: z.enum(["home", "shell"]) }) });

const SLOT_OF = { home: "home.main", shell: "shell.sidebar" } as const;

const EDITING: EditMode = { kind: "editing" };
const VIEWING: EditMode = { blocked: null, kind: "viewing" };
/** Another layout is in edit mode: Customize is disabled. */
const BLOCKED: EditMode = { blocked: "elsewhere", kind: "viewing" };
/** In edit mode, waiting for another layout's to end. */
const WAITING: EditMode = { kind: "paused", reason: "elsewhere" };

/** Clicks an element, as a person would, and waits for what that set off. */
const click = (element: Element | null | undefined) =>
  settled(() => {
    assert.ok(element instanceof HTMLElement, "the element to click");
    element.click();
  });

/** The items of the open menu (it portals into the document's body). */
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];

/**
 * A server holding every write until the test answers it, the way `layouts.update` answers: with
 * the home layout as `answer(layout)` says. A read of a layout (each write invalidates them)
 * answers at once, with the last layout a write answered for its surface; a read of the activity
 * (the toolbar's Undo) with none.
 */
const holdCalls = async (t: TestContext) => {
  const waiting: { ops: unknown[]; response: ServerResponse }[] = [];
  const stored = new Map<string, Layout>();
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      if (request.url?.endsWith("/layouts/get") === true) {
        const { surface } = readSchema.parse(JSON.parse(body)).json;
        const layout = stored.get(surface) ?? layoutOf(surface, SLOT_OF[surface]);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ json: { layout }, meta: [] }));
        return;
      }
      if (request.url?.endsWith("/activity/list") === true) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ json: { entries: [], nextCursor: null }, meta: [] }));
        return;
      }
      waiting.push({ ops: callSchema.parse(JSON.parse(body)).json.ops, response });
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
  return {
    answer: (index: number, layout: Layout) => {
      const call = waiting[index];
      assert.ok(call, `call ${index}`);
      stored.set(layout.surface, layout);
      call.response.writeHead(200, { "content-type": "application/json" });
      call.response.end(JSON.stringify({ json: { layout }, meta: [] }));
    },
    /** The ops of each call that reached the server, in order. */
    received: () => waiting.map(({ ops }) => ops),
  };
};

const Editor = ({
  children,
  onEditor,
  target,
}: {
  children?: ReactNode;
  onEditor: (editor: LayoutEditor) => void;
  target: LayoutTarget;
}) => {
  const editor = useLayoutEditor(target, keepOptions);
  useEffect(() => {
    onEditor(editor);
  });
  return (
    <LayoutEditorProvider editor={editor}>
      <LayoutEditorToolbar />
      {children}
    </LayoutEditorProvider>
  );
};

/**
 * A page's editor beside the sidebar's, as the app has them, in the document (menus portal into
 * it): `showPage` hides and shows the page as Next does a route the person left and came back to.
 * The page is `home`, its main slot drawn only when `withSlot`.
 */
const mountWorkspace = async (
  t: TestContext,
  { home = layoutOf("home", "home.main"), withSlot = false } = {},
) => {
  // The app's, so a save invalidates the layouts as there. `clear()` leaves a finished
  // mutation's collection timer running, which holds the process open.
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({
    ...defaults,
    mutations: { gcTime: Infinity, retry: false },
    queries: { ...defaults.queries, staleTime: Infinity },
  });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: { ...HOME, workspace } }), {
    layout: home,
  });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: { ...SHELL, workspace } }), {
    layout: layoutOf("shell", "shell.sidebar"),
  });
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), OWNER);
  const editors = new Map<LayoutTarget, LayoutEditor>();
  const editorOf = (target: LayoutTarget) => {
    const editor = editors.get(target);
    assert.ok(editor);
    return editor;
  };
  const tree = (mode: "hidden" | "visible") => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
          <Activity mode={mode}>
            <Editor target={HOME} onEditor={(editor) => editors.set(HOME, editor)}>
              {withSlot ? <Slot context={{}} slot="home.main" /> : null}
            </Editor>
          </Activity>
          <Editor target={SHELL} onEditor={(editor) => editors.set(SHELL, editor)} />
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>
  );
  const { container, render, unmount } = await mount(tree("visible"));
  document.body.append(container);
  t.after(async () => {
    await unmount();
    container.remove();
    queryClient.clear();
  });
  return {
    /** Renders `ui` statically inside the page's editor, as the page does. */
    inPage: (ui: ReactNode) =>
      renderToStaticMarkup(
        <QueryClientProvider client={queryClient}>
          <WorkspaceSlug value={workspace}>
            <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
              <LayoutEditorProvider editor={editorOf(HOME)}>{ui}</LayoutEditorProvider>
            </PluginHostContext>
          </WorkspaceSlug>
        </QueryClientProvider>,
      ),
    page: () => editorOf(HOME),
    queryClient,
    showPage: (shown: boolean) => render(tree(shown ? "visible" : "hidden")),
    sidebar: () => editorOf(SHELL),
  };
};

describe("a layout's edit mode", () => {
  test("a page shown again in edit mode takes edit mode back", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    assert.deepEqual(sidebar().mode, BLOCKED);

    await showPage(false);
    assert.deepEqual(sidebar().mode, VIEWING, "a hidden page holds nothing");

    await showPage(true);
    assert.deepEqual(page().mode, EDITING);
    assert.deepEqual(sidebar().mode, BLOCKED, "the sidebar's Customize is disabled again");
  });

  test("a page shown while another layout edits waits in edit mode, and carries on after", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));

    await showPage(true);
    assert.deepEqual(page().mode, WAITING);
    assert.deepEqual(sidebar().mode, EDITING, "the sidebar keeps what it claimed");

    await settled(() => sidebar().dispatch({ type: "stop" }));
    assert.deepEqual(page().mode, EDITING);
    assert.deepEqual(sidebar().mode, BLOCKED, "the page holds edit mode again");
  });

  test("a page waiting for another layout saves nothing", async (t) => {
    await holdCalls(t);
    const { page, queryClient, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    assert.deepEqual(page().mode, WAITING);
    assert.equal(queryClient.isMutating(), 0, "nothing is saved");
  });

  test("Done on a waiting page leaves the other layout in edit mode", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    await settled(() => page().dispatch({ type: "stop" }));
    assert.deepEqual(page().mode, BLOCKED);
    assert.deepEqual(sidebar().mode, EDITING);
  });

  test("a section being configured doesn't reopen after the page waited for another layout", async (t) => {
    const stored = layoutOf("home", "home.main");
    const options = { properties: {}, type: "object" };
    const home: Layout = {
      ...stored,
      contributions: stored.contributions.map((contribution) =>
        contribution.id === ONE ? { ...contribution, optionsSchema: options } : contribution,
      ),
    };
    const { page, showPage, sidebar } = await mountWorkspace(t, { home, withSlot: true });
    await settled(() => page().dispatch({ type: "start" }));
    await click(document.querySelector('button[aria-label="One options"]'));
    await click(menuItems().find((item) => item.textContent === "Configure…"));
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Configure One/u);

    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);
    await settled(() => sidebar().dispatch({ type: "stop" }));
    assert.deepEqual(page().mode, EDITING);
    assert.equal(document.querySelector('[role="dialog"]'), null);
  });

  test("a waiting page offers only Done, and shows no frames", async (t) => {
    const { inPage, page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    const editing = inPage(<LayoutEditorToolbar />);
    assert.match(editing, />Done</u);
    assert.match(editing, />Reset</u);
    assert.match(editing, /Save for everyone/u);

    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    const waiting = inPage(<LayoutEditorToolbar />);
    assert.match(waiting, />Done</u);
    assert.match(waiting, /Finish customizing the other layout/u);
    assert.doesNotMatch(waiting, />Reset</u);
    assert.doesNotMatch(waiting, /Save for everyone/u);
    const slot = inPage(<Slot context={{}} slot="home.main" />);
    assert.match(slot, /<h2[^>]*>One<\/h2>/u);
    assert.doesNotMatch(slot, /One options/u);
  });

  test("a member's edit mode has no Save for everyone", async (t) => {
    const { inPage, page, queryClient } = await mountWorkspace(t);
    queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), MEMBER);
    await settled(() => page().dispatch({ type: "start" }));
    const toolbar = inPage(<LayoutEditorToolbar />);
    assert.match(toolbar, />Done</u);
    assert.match(toolbar, />Reset</u);
    assert.doesNotMatch(toolbar, /Save for everyone/u);
  });

  test("Escape leaves the layout in edit mode, not one waiting for it", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    await settled(() =>
      document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })),
    );
    assert.deepEqual(sidebar().mode, BLOCKED);
    assert.deepEqual(page().mode, EDITING);
  });

  test("a change is saved for the viewer at once, and shows until the saved layout is read", async (t) => {
    const server = await holdCalls(t);
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    await settledUntil(() => server.received().length === 1);
    assert.deepEqual(server.received(), [[HIDE_ONE]]);
    assert.equal(hiddenBy(page().layout, ONE), "me");
    assert.equal(page().layout.layers.me.customized, true);

    const saved = page().layout;
    server.answer(0, saved);
    await settledUntil(() => page().stored.layers.me.customized && page().layout === page().stored);
    assert.deepEqual(page().layout, saved, "the page goes on to the saved layout");
  });

  test("changes go one at a time, in order; the page shows them all, and announces the last", async (t) => {
    const server = await holdCalls(t);
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      const { dispatch } = page();
      dispatch({ op: HIDE_ONE, type: "op" });
      dispatch({ op: HIDE_TWO, type: "op" });
    });
    await settledUntil(() => server.received().length === 1);
    assert.equal(hiddenBy(page().layout, ONE), "me");
    assert.equal(hiddenBy(page().layout, TWO), "me");
    assert.equal(page().announcement, "Two hidden");

    server.answer(0, layoutOf("home", "home.main"));
    await settledUntil(() => server.received().length === 2);
    assert.deepEqual(server.received(), [[HIDE_ONE], [HIDE_TWO]]);
    server.answer(1, layoutOf("home", "home.main"));
    await settledUntil(() => page().layout === page().stored);
  });

  test("an action right after leaving finds edit mode over", async (t) => {
    const { page, queryClient } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      const { dispatch } = page();
      dispatch({ type: "stop" });
      dispatch({ op: HIDE_ONE, type: "op" });
    });
    assert.deepEqual(page().mode, VIEWING);
    assert.equal(queryClient.isMutating(), 0, "nothing is saved");
  });

  test("a move no frame showed takes no focus from a later one", async (t) => {
    const server = await holdCalls(t);
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      page().moveFocus.follow(ONE);
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    let focused = false;
    page().moveFocus.frameMounted(ONE, { focus: () => (focused = true) });
    assert.equal(focused, false);
    await settledUntil(() => server.received().length === 1);
    server.answer(0, layoutOf("home", "home.main"));
    await settledUntil(() => page().layout === page().stored);
  });
});
