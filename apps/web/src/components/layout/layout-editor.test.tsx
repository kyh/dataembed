import { mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { Activity, useEffect } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import { LAYOUT_CHANGED_REASON } from "@repo/contract/error-data";
import type {
  Layout,
  LayoutContributionInfo,
  LayoutOp,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
import { keepOptions } from "@repo/contract/layout/resolve-layout";
import type { SlotId } from "@repo/contract/plugin/slots";
import { orpc } from "@/orpc/client";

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
  plugin: { id: "test", name: "Test", tier: "core" },
  rank: 3,
  state: "available",
  title,
});

const layoutOf = (surface: Layout["surface"], slot: SlotId): Layout => ({
  contributions: [section(ONE, "One", slot), section(TWO, "Two", slot)],
  diagnostics: [],
  layers: {
    everyone: { customized: false, doc: { items: {}, order: {} }, revision: 0 },
    me: { customized: false, doc: { items: {}, order: {} }, revision: 0 },
  },
  object: null,
  offered: [],
  slots: [],
  surface,
});

const HOME: LayoutTarget = { surface: "home" };
const SHELL: LayoutTarget = { surface: "shell" };

const Editor = ({
  onEditor,
  target,
}: {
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
    </LayoutEditorProvider>
  );
};

/**
 * A page's editor beside the sidebar's, as the app has them: `showPage` hides and shows the page
 * as Next does a route the person left and came back to.
 */
const mountWorkspace = async (t: TestContext) => {
  // `clear()` leaves a finished mutation's collection timer running, which holds the process open.
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { staleTime: Infinity } },
  });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: HOME }), {
    layout: layoutOf("home", "home.main"),
  });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: SHELL }), {
    layout: layoutOf("shell", "shell.sidebar"),
  });
  const editors = new Map<LayoutTarget, LayoutEditor>();
  const editorOf = (target: LayoutTarget) => {
    const editor = editors.get(target);
    assert.ok(editor);
    return editor;
  };
  const tree = (mode: "hidden" | "visible") => (
    <QueryClientProvider client={queryClient}>
      <Activity mode={mode}>
        <Editor target={HOME} onEditor={(editor) => editors.set(HOME, editor)} />
      </Activity>
      <Editor target={SHELL} onEditor={(editor) => editors.set(SHELL, editor)} />
    </QueryClientProvider>
  );
  const { render, unmount } = await mount(tree("visible"));
  t.after(async () => {
    await unmount();
    queryClient.clear();
  });
  return {
    page: () => editorOf(HOME),
    showPage: (shown: boolean) => render(tree(shown ? "visible" : "hidden")),
    sidebar: () => editorOf(SHELL),
  };
};

/** Answers every call the way `layouts.update` refuses a save over a newer layer. */
const serveConflicts = async (t: TestContext) => {
  const server = createServer((_request, response) => {
    const error = new ORPCError("CONFLICT", { data: { reason: LAYOUT_CHANGED_REASON } });
    response.writeHead(409, { "content-type": "application/json" });
    response.end(JSON.stringify({ json: error.toJSON(), meta: [] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = z.object({ port: z.number() }).parse(server.address());
  window.location.assign(`http://127.0.0.1:${port}`);
};

const inEditor = (editor: LayoutEditor, ui: React.ReactNode) =>
  renderToStaticMarkup(<LayoutEditorProvider editor={editor}>{ui}</LayoutEditorProvider>);

describe("a layout's edit mode", () => {
  test("a page shown again with a draft takes edit mode back", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    assert.equal(sidebar().editingElsewhere, true);

    await showPage(false);
    assert.equal(sidebar().editingElsewhere, false, "a hidden page holds nothing");

    await showPage(true);
    assert.deepEqual(page().draft?.ops, [HIDE_ONE]);
    assert.equal(page().editingElsewhere, false);
    assert.equal(sidebar().editingElsewhere, true, "the sidebar's Customize is disabled again");
  });

  test("a page shown while another layout edits keeps its draft, and carries on after", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));

    await showPage(true);
    assert.deepEqual(page().draft?.ops, [HIDE_ONE]);
    assert.equal(page().editingElsewhere, true);
    assert.equal(sidebar().editingElsewhere, false, "the sidebar keeps what it claimed");

    await settled(() => sidebar().leave());
    assert.equal(sidebar().draft, null);
    assert.equal(page().editingElsewhere, false);
    assert.deepEqual(page().draft?.ops, [HIDE_ONE]);
    assert.equal(sidebar().editingElsewhere, true, "the page holds edit mode again");
  });

  test("a waiting draft offers only Cancel, and its page shows no frames", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    const editing = inEditor(page(), <LayoutEditorToolbar />);
    assert.match(editing, />Save</u);
    assert.match(editing, />Undo</u);
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));

    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    const waiting = inEditor(page(), <LayoutEditorToolbar />);
    assert.match(waiting, />Cancel</u);
    assert.match(waiting, /Finish customizing the other layout/u);
    assert.doesNotMatch(waiting, />Save</u);
    assert.doesNotMatch(waiting, />Undo</u);
    const slot = inEditor(page(), <Slot context={{}} slot="home.main" />);
    assert.match(slot, /<h2[^>]*>Two<\/h2>/u, "the page shows the draft's preview");
    assert.doesNotMatch(slot, /<h2[^>]*>One<\/h2>/u);
    assert.doesNotMatch(slot, /Two options/u);
  });

  test("Escape leaves the layout in edit mode, not a draft waiting for it", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    await settled(() =>
      document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })),
    );
    assert.equal(sidebar().draft, null);
    assert.deepEqual(page().draft?.ops, []);
  });

  test("a conflict that was cancelled doesn't follow the next session", async (t) => {
    await serveConflicts(t);
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    await settled(() => page().save());
    await settledUntil(() => page().conflict);
    assert.deepEqual(page().draft?.ops, [HIDE_ONE], "a conflict keeps the draft");

    await settled(() => page().dispatch({ type: "undo" }));
    await settled(() => page().leave());
    assert.equal(page().draft, null);

    await settled(() => page().dispatch({ type: "start" }));
    assert.equal(page().conflict, false);
  });

  test("an action right after leaving finds edit mode over", async (t) => {
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      const { dispatch, leave } = page();
      leave();
      dispatch({ op: HIDE_ONE, type: "op" });
    });
    assert.equal(page().draft, null);
  });

  test("a move no frame showed takes no focus from a later one", async (t) => {
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      page().moveFocus.follow(ONE);
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    let focused = false;
    page().moveFocus.frameMounted(ONE, { focus: () => (focused = true) });
    assert.equal(focused, false);
  });

  test("actions in one event build on each other, and the last one is announced", async (t) => {
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      const { dispatch } = page();
      dispatch({ op: HIDE_ONE, type: "op" });
      dispatch({ op: HIDE_TWO, type: "op" });
    });
    assert.deepEqual(page().draft?.ops, [HIDE_ONE, HIDE_TWO]);
    assert.equal(page().announcement, "Two hidden");
  });
});
