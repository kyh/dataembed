import {
  buttonNamed,
  click,
  menuItems,
  mount,
  pressEscape,
  settled,
  settledUntil,
} from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { Activity, useEffect } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type {
  Layout,
  LayoutDoc,
  LayoutOp,
  LayoutTarget,
} from "@repo/contract/layout/layout-schema";
import { EMPTY_LAYOUT_DOC } from "@repo/contract/layout/layout-schema";
import { doc, keepOptions, section } from "@repo/contract/layout/layout.fixture";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";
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

const SLOT_OF = { home: "home.main", shell: "shell.sidebar" } as const;

/** A page of One and Two as the server answers it, with the viewer's and everyone's changes. */
const layoutOf = (
  surface: keyof typeof SLOT_OF,
  {
    everyone = EMPTY_LAYOUT_DOC,
    me = EMPTY_LAYOUT_DOC,
  }: { everyone?: LayoutDoc; me?: LayoutDoc } = {},
): Layout => {
  const slot = SLOT_OF[surface];
  const contributions = [
    section(ONE, { order: 10, slot, title: "One" }),
    section(TWO, { order: 10, slot, title: "Two" }),
  ];
  return {
    contributions,
    layers: {
      everyone: { customized: everyone !== EMPTY_LAYOUT_DOC, doc: everyone },
      me: { customized: me !== EMPTY_LAYOUT_DOC, doc: me },
    },
    object: null,
    surface,
    ...resolveLayout({
      contributions,
      layers: { everyone, me },
      parseOptions: keepOptions,
      surface,
    }),
  };
};

/** The viewer hid One for themselves; everyone's layout hides Two. */
const CHANGED = layoutOf("home", {
  everyone: doc({ items: { [TWO]: { hidden: true } } }),
  me: doc({ items: { [ONE]: { hidden: true } } }),
});

const OWNER: WorkspaceSummary = {
  dataSourceCount: 0,
  objectCount: 0,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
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

/** The viewer's change `op` to the home page, as it reaches the server. */
const update = (op: LayoutOp) => ({
  input: { ops: [op], surface: "home", workspace },
  procedure: "layouts.update",
});

const callSchema = z.object({ json: z.unknown() });
const readSchema = z.object({ json: z.object({ surface: z.enum(["home", "shell"]) }) });

const EDITING: EditMode = { kind: "editing" };
const VIEWING: EditMode = { blocked: null, kind: "viewing" };
/** Another layout is in edit mode: Customize is disabled. */
const BLOCKED: EditMode = { blocked: "elsewhere", kind: "viewing" };
/** In edit mode, waiting for another layout's to end. */
const WAITING: EditMode = { kind: "paused", reason: "elsewhere" };

/**
 * Holds every write until the test answers it, the way a layout write answers: with the layout
 * `answer` is given and the activity entries it logged. A read of a layout (each write invalidates
 * them) answers at once, with the last layout a write answered for its surface.
 */
const holdCalls = (t: TestContext) => {
  const waiting: { input: unknown; procedure: string; respond: (response: Response) => void }[] =
    [];
  const stored = new Map<string, Layout>();
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const procedure = url.split("/").slice(-2).join(".");
    const body: unknown = JSON.parse(String(init.body));
    switch (procedure) {
      case "layouts.get": {
        const { surface } = readSchema.parse(body).json;
        const layout = stored.get(surface) ?? layoutOf(surface);
        return Promise.resolve(Response.json({ json: { layout } }));
      }
      default: {
        const { promise, resolve } = Promise.withResolvers<Response>();
        waiting.push({ input: callSchema.parse(body).json, procedure, respond: resolve });
        return promise;
      }
    }
  });
  return {
    answer: (index: number, layout: Layout, activityIds: readonly string[] = []) => {
      const call = waiting[index];
      assert.ok(call, `call ${index}`);
      stored.set(layout.surface, layout);
      call.respond(Response.json({ json: { activityIds, layout } }));
    },
    /** The procedure and input of each write that reached the server, in order. */
    received: () => waiting.map(({ input, procedure }) => ({ input, procedure })),
  };
};

/** Opens a section's menu (it portals into the document): the text of its items. */
const openMenu = async (title: string) => {
  await click(document.querySelector(`button[aria-label="${title} options"]`));
  return menuItems().map((item) => item.textContent);
};

/** The text a section's frame heads it with: its title and badges. */
const frameHeading = (title: string) =>
  document.querySelector(`button[aria-label="${title} options"]`)?.parentElement?.textContent ?? "";

/** Picks an item of the open menu by its text. */
const pick = (text: string) => click(menuItems().find((item) => item.textContent === text));

/** The page's Undo button. */
const undoButton = () => {
  const found = buttonNamed("Undo");
  assert.ok(found, "the toolbar's Undo");
  return found;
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
 * The page is `home`, its main slot drawn only when `withSlot`; the viewer is `summary`'s.
 */
const mountWorkspace = async (
  t: TestContext,
  {
    home = layoutOf("home"),
    summary = OWNER,
    withSlot = false,
  }: {
    home?: Layout;
    summary?: WorkspaceSummary;
    withSlot?: boolean;
  } = {},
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
    layout: layoutOf("shell"),
  });
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), summary);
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
    /** Waits for the reads a write refreshes, so none is cut off when the test ends. */
    idle: () => settledUntil(() => queryClient.isFetching() === 0),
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
    /** The page's layout as last read from the server, without in-flight changes. */
    stored: () =>
      queryClient.getQueryData(orpc.layouts.get.queryKey({ input: { ...HOME, workspace } }))
        ?.layout,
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
    holdCalls(t);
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
    const stored = layoutOf("home");
    const options = { properties: { limit: { type: "integer" } }, type: "object" };
    const home: Layout = {
      ...stored,
      contributions: stored.contributions.map((contribution) =>
        contribution.id === ONE ? { ...contribution, optionsSchema: options } : contribution,
      ),
    };
    const { page, showPage, sidebar } = await mountWorkspace(t, { home, withSlot: true });
    await settled(() => page().dispatch({ type: "start" }));
    await openMenu("One");
    await pick("Configure…");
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

  test("a member's edit mode has nothing for everyone, in the toolbar or a section's menu", async (t) => {
    const { inPage, page } = await mountWorkspace(t, {
      home: CHANGED,
      summary: MEMBER,
      withSlot: true,
    });
    await settled(() => page().dispatch({ type: "start" }));
    const toolbar = inPage(<LayoutEditorToolbar />);
    assert.match(toolbar, />Done</u);
    assert.match(toolbar, />Reset</u);
    assert.doesNotMatch(toolbar, /Save for everyone/u);
    const ones = await openMenu("One");
    assert.ok(ones.includes("Reset this section"));
    assert.ok(!ones.includes("Save for everyone"));
    assert.ok(!ones.includes("Reset for everyone"));
  });

  test("a section's menu saves the viewer's change to it for everyone, or resets everyone's", async (t) => {
    const server = holdCalls(t);
    const { idle, page } = await mountWorkspace(t, { home: CHANGED, withSlot: true });
    await settled(() => page().dispatch({ type: "start" }));
    const ones = await openMenu("One");
    assert.ok(ones.includes("Reset this section"));
    assert.ok(ones.includes("Save for everyone"));
    assert.ok(!ones.includes("Reset for everyone"), "everyone's layout leaves One alone");
    await pick("Save for everyone");
    await settledUntil(() => server.received().length === 1);
    assert.deepEqual(server.received(), [
      {
        input: { promote: [ONE], surface: "home", workspace },
        procedure: "layouts.saveForEveryone",
      },
    ]);
    server.answer(0, CHANGED);

    const twos = await openMenu("Two");
    assert.ok(twos.includes("Reset for everyone"));
    assert.ok(!twos.includes("Save for everyone"), "the viewer changed nothing of Two");
    assert.ok(!twos.includes("Reset this section"));
    await pick("Reset for everyone");
    await settledUntil(() => server.received().length === 2);
    assert.deepEqual(server.received()[1], {
      input: { ops: [{ id: TWO, op: "reset" }], surface: "home", workspace },
      procedure: "layouts.saveForEveryone",
    });
    server.answer(1, CHANGED);
    await idle();
  });

  test("a section is marked and reset for a change of its own, not for its place in a new order", async (t) => {
    const home = layoutOf("home", {
      everyone: doc({ items: { [TWO]: { hidden: true } } }),
      me: doc({ order: { "home.main": [TWO, ONE] } }),
    });
    const { page } = await mountWorkspace(t, { home, withSlot: true });
    await settled(() => page().dispatch({ type: "start" }));
    assert.doesNotMatch(frameHeading("One"), /Just me|Everyone/u);
    assert.match(frameHeading("Two"), /Everyone/u);
    const ones = await openMenu("One");
    assert.ok(!ones.includes("Reset this section"));
  });

  test("Undo goes back through the viewer's changes to the page, newest first", async (t) => {
    const server = holdCalls(t);
    const { page, queryClient } = await mountWorkspace(t);
    /** Once the writes so far have landed: a pending undo's button is only aria-disabled. */
    const undoReady = () => settledUntil(() => queryClient.isMutating() === 0 && !page().undoing);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      const { dispatch } = page();
      dispatch({ op: HIDE_ONE, type: "op" });
      dispatch({ op: HIDE_TWO, type: "op" });
    });
    await settledUntil(() => server.received().length === 1);
    server.answer(0, layoutOf("home"), ["hid-one"]);
    await settledUntil(() => server.received().length === 2);
    server.answer(1, layoutOf("home"), ["hid-two"]);
    await undoReady();

    await click(undoButton());
    await settledUntil(() => server.received().length === 3);
    server.answer(2, layoutOf("home"), ["undid-two"]);
    await undoReady();
    await click(undoButton());
    await settledUntil(() => server.received().length === 4);
    assert.deepEqual(server.received().slice(2), [
      { input: { activityIds: ["hid-two"], workspace }, procedure: "activity.undo" },
      { input: { activityIds: ["hid-one"], workspace }, procedure: "activity.undo" },
    ]);
    server.answer(3, layoutOf("home"), ["undid-one"]);
    await undoReady();
    assert.equal(undoButton().disabled, true, "an undo's own entries aren't undone in turn");
  });

  test("Undo is disabled until the viewer changes the page", async (t) => {
    const { page } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    assert.equal(undoButton().disabled, true);
  });

  test("Escape leaves the layout in edit mode, not one waiting for it", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await showPage(false);
    await settled(() => sidebar().dispatch({ type: "start" }));
    await showPage(true);

    await pressEscape();
    assert.deepEqual(sidebar().mode, BLOCKED);
    assert.deepEqual(page().mode, EDITING);
  });

  test("a change is saved for the viewer at once, and shows until the saved layout is read", async (t) => {
    const server = holdCalls(t);
    const { page, stored } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => page().dispatch({ op: HIDE_ONE, type: "op" }));
    await settledUntil(() => server.received().length === 1);
    assert.deepEqual(server.received(), [update(HIDE_ONE)]);
    assert.equal(hiddenBy(page().layout, ONE), "me");
    assert.equal(page().layout.layers.me.customized, true);

    const saved = page().layout;
    server.answer(0, saved);
    await settledUntil(() => stored()?.layers.me.customized === true && page().layout === stored());
    assert.deepEqual(page().layout, saved, "the page goes on to the saved layout");
  });

  test("changes go one at a time, in order; the page shows them all, and announces the last", async (t) => {
    const server = holdCalls(t);
    const { page, stored } = await mountWorkspace(t);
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

    server.answer(0, layoutOf("home"));
    await settledUntil(() => server.received().length === 2);
    assert.deepEqual(server.received(), [update(HIDE_ONE), update(HIDE_TWO)]);
    server.answer(1, layoutOf("home"));
    await settledUntil(() => page().layout === stored());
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
    const server = holdCalls(t);
    const { page, stored } = await mountWorkspace(t);
    await settled(() => page().dispatch({ type: "start" }));
    await settled(() => {
      page().moveFocus.follow(ONE);
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    let focused = false;
    page().moveFocus.frameMounted(ONE, { focus: () => (focused = true) });
    assert.equal(focused, false);
    await settledUntil(() => server.received().length === 1);
    server.answer(0, layoutOf("home"));
    await settledUntil(() => page().layout === stored());
  });
});
