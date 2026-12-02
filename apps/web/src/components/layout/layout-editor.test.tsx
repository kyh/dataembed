import "@repo/ui/test/browser";

import assert from "node:assert/strict";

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
import { Toaster } from "@repo/ui/components/sonner";
import {
  buttonNamed,
  click,
  menuItems,
  mount,
  pressEscape,
  settled,
  settledUntil,
} from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { Activity, useEffect } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { rpc, server } from "#/test/msw.ts";

import type { EditMode } from "./edit-mode.ts";
import type { LayoutEditor } from "./layout-editor.tsx";
import { LayoutEditorProvider, LayoutEditorToolbar, useLayoutEditor } from "./layout-editor.tsx";
import { LayoutPlace } from "./layout-place.tsx";

const ONE = "test/one";
const TWO = "test/two";
const HIDE_ONE: LayoutOp = { id: ONE, op: "hide" };
const HIDE_TWO: LayoutOp = { id: TWO, op: "hide" };

const PLACE_OF = { home: "home", shell: "sidebar" } as const;

const layoutOf = (
  surface: keyof typeof PLACE_OF,
  {
    everyone = EMPTY_LAYOUT_DOC,
    me = EMPTY_LAYOUT_DOC,
  }: { everyone?: LayoutDoc; me?: LayoutDoc } = {},
) => {
  const place = PLACE_OF[surface];

  const contributions = [
    section(ONE, { order: 10, place, title: "One" }),
    section(TWO, { order: 10, place, title: "Two" }),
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

const workspace = "acme-k3x9q0";
const HOME: LayoutTarget = { surface: "home" };
const SHELL: LayoutTarget = { surface: "shell" };

const hiddenBy = (layout: Layout, id: string) =>
  layout.places.flatMap((place) => place.sections).find((candidate) => candidate.id === id)
    ?.hiddenBy;

const update = (op: LayoutOp) => ({
  input: { ops: [op], surface: "home", workspace },
  procedure: "layouts.update",
});

const callSchema = z.object({ json: z.unknown() });
const readSchema = z.object({ json: z.object({ surface: z.enum(["home", "shell"]) }) });

const EDITING: EditMode = { kind: "editing" };
const VIEWING: EditMode = { blocked: null, kind: "viewing" };
const BLOCKED: EditMode = { blocked: "elsewhere", kind: "viewing" };
const WAITING: EditMode = { kind: "paused", reason: "elsewhere" };

const holdCalls = () => {
  const waiting: { input: unknown; procedure: string; respond: (response: Response) => void }[] =
    [];

  const stored = new Map<string, Layout>();

  const held =
    (procedure: string) =>
    async ({ request }: { request: Request }) => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      waiting.push({
        input: callSchema.parse(await request.json()).json,
        procedure,
        respond: resolve,
      });

      return await promise;
    };

  server.use(
    rpc("layouts", "get", async ({ request }) => {
      const { surface } = readSchema.parse(await request.json()).json;
      const layout = stored.get(surface) ?? layoutOf(surface);

      return HttpResponse.json({ json: { layout } });
    }),
    rpc("layouts", "update", held("layouts.update")),
    rpc("layouts", "saveForEveryone", held("layouts.saveForEveryone")),
    rpc("activity", "undo", held("activity.undo")),
  );

  return {
    answer: (index: number, layout: Layout, activityIds: readonly string[] = []) => {
      const call = waiting[index];
      assert.ok(call, `call ${index}`);
      stored.set(layout.surface, layout);
      call.respond(Response.json({ json: { activityIds, layout } }));
    },
    received: () => waiting.map(({ input, procedure }) => ({ input, procedure })),
  };
};

const openMenu = async (title: string) => {
  await click(document.querySelector(`button[aria-label="${title} options"]`));

  return menuItems().map((item) => item.textContent);
};

const sectionHeading = (title: string) =>
  document.querySelector(`button[aria-label="${title} options"]`)?.parentElement?.textContent ?? "";

const pick = async (text: string) => {
  await click(menuItems().find((item) => item.textContent === text));
};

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

const mountWorkspace = async (
  t: TestContext,
  {
    home = layoutOf("home"),
    summary = OWNER,
    withPlace = false,
  }: {
    home?: Layout;
    summary?: WorkspaceSummary;
    withPlace?: boolean;
  } = {},
) => {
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
  queryClient.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace } }), summary);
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
            <Editor
              target={HOME}
              onEditor={(editor) => {
                editors.set(HOME, editor);
              }}
            >
              {withPlace ? <LayoutPlace context={{}} place="home" /> : null}
            </Editor>
          </Activity>
          <Editor
            target={SHELL}
            onEditor={(editor) => {
              editors.set(SHELL, editor);
            }}
          />
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>
  );

  const { container, render, unmount } = await mount(tree("visible"));
  document.body.append(container);
  t.onTestFinished(async () => {
    await unmount();
    container.remove();
    queryClient.clear();
  });

  return {
    idle: async () => {
      await settledUntil(() => queryClient.isFetching() === 0);
    },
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
    showPage: async (shown: boolean) => {
      await render(tree(shown ? "visible" : "hidden"));
    },
    sidebar: () => editorOf(SHELL),
    stored: () =>
      queryClient.getQueryData(orpc.layouts.get.queryKey({ input: { ...HOME, workspace } }))
        ?.layout,
  };
};

describe("a layout's edit mode", () => {
  test("a page shown again in edit mode takes edit mode back", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    assert.deepEqual(sidebar().mode, BLOCKED);

    await showPage(false);
    assert.deepEqual(sidebar().mode, VIEWING, "a hidden page holds nothing");

    await showPage(true);
    assert.deepEqual(page().mode, EDITING);
    assert.deepEqual(sidebar().mode, BLOCKED, "the sidebar's Customize is disabled again");
  });

  test("a page shown while another layout edits waits in edit mode, and carries on after", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });

    await showPage(true);
    assert.deepEqual(page().mode, WAITING);
    assert.deepEqual(sidebar().mode, EDITING, "the sidebar keeps what it claimed");

    await settled(() => {
      sidebar().dispatch({ type: "stop" });
    });
    assert.deepEqual(page().mode, EDITING);
    assert.deepEqual(sidebar().mode, BLOCKED, "the page holds edit mode again");
  });

  test("a page waiting for another layout saves nothing", async (t) => {
    holdCalls();
    const { page, queryClient, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });
    await showPage(true);

    await settled(() => {
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    assert.deepEqual(page().mode, WAITING);
    assert.equal(queryClient.isMutating(), 0, "nothing is saved");
  });

  test("Done on a waiting page leaves the other layout in edit mode", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });
    await showPage(true);

    await settled(() => {
      page().dispatch({ type: "stop" });
    });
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

    const { page, showPage, sidebar } = await mountWorkspace(t, { home, withPlace: true });
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await openMenu("One");
    await pick("Configure…");
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Configure One/u);

    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });
    await showPage(true);
    await settled(() => {
      sidebar().dispatch({ type: "stop" });
    });
    assert.deepEqual(page().mode, EDITING);
    assert.equal(document.querySelector('[role="dialog"]'), null);
  });

  test("a waiting page offers only Done, and shows no editable sections", async (t) => {
    const { inPage, page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    const editing = inPage(<LayoutEditorToolbar />);
    assert.match(editing, />Done</u);
    assert.match(editing, />Reset</u);
    assert.match(editing, /Save for everyone/u);

    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });
    await showPage(true);

    const waiting = inPage(<LayoutEditorToolbar />);
    assert.match(waiting, />Done</u);
    assert.match(waiting, /Finish customizing the other layout/u);
    assert.doesNotMatch(waiting, />Reset</u);
    assert.doesNotMatch(waiting, /Save for everyone/u);
    const place = inPage(<LayoutPlace context={{}} place="home" />);
    assert.match(place, /<h2[^>]*>One<\/h2>/u);
    assert.doesNotMatch(place, /One options/u);
  });

  test("a member's edit mode has nothing for everyone, in the toolbar or a section's menu", async (t) => {
    const { inPage, page } = await mountWorkspace(t, {
      home: CHANGED,
      summary: MEMBER,
      withPlace: true,
    });

    await settled(() => {
      page().dispatch({ type: "start" });
    });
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
    const calls = holdCalls();
    const { idle, page } = await mountWorkspace(t, { home: CHANGED, withPlace: true });
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    const ones = await openMenu("One");
    assert.ok(ones.includes("Reset this section"));
    assert.ok(ones.includes("Save for everyone"));
    assert.ok(!ones.includes("Reset for everyone"), "everyone's layout leaves One alone");
    await pick("Save for everyone");
    await settledUntil(() => calls.received().length === 1);
    assert.deepEqual(calls.received(), [
      {
        input: { promote: [ONE], surface: "home", workspace },
        procedure: "layouts.saveForEveryone",
      },
    ]);
    calls.answer(0, CHANGED);

    const twos = await openMenu("Two");
    assert.ok(twos.includes("Reset for everyone"));
    assert.ok(!twos.includes("Save for everyone"), "the viewer changed nothing of Two");
    assert.ok(!twos.includes("Reset this section"));
    await pick("Reset for everyone");
    await settledUntil(() => calls.received().length === 2);
    assert.deepEqual(calls.received()[1], {
      input: { ops: [{ id: TWO, op: "reset" }], surface: "home", workspace },
      procedure: "layouts.saveForEveryone",
    });
    calls.answer(1, CHANGED);
    await idle();
  });

  test("a section is marked and reset for a change of its own, not for its place in a new order", async (t) => {
    const home = layoutOf("home", {
      everyone: doc({ items: { [TWO]: { hidden: true } } }),
      me: doc({ order: { home: [TWO, ONE] } }),
    });

    const { page } = await mountWorkspace(t, { home, withPlace: true });
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    assert.doesNotMatch(sectionHeading("One"), /Just me|Everyone/u);
    assert.match(sectionHeading("Two"), /Everyone/u);
    const ones = await openMenu("One");
    assert.ok(!ones.includes("Reset this section"));
  });

  test("Undo goes back through the viewer's changes to the page, newest first", async (t) => {
    const calls = holdCalls();
    const { page, queryClient } = await mountWorkspace(t);

    const undoReady = async () => {
      await settledUntil(() => queryClient.isMutating() === 0 && !page().undoing);
    };

    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      const { dispatch } = page();
      dispatch({ op: HIDE_ONE, type: "op" });
      dispatch({ op: HIDE_TWO, type: "op" });
    });
    await settledUntil(() => calls.received().length === 1);
    calls.answer(0, layoutOf("home"), ["hid-one"]);
    await settledUntil(() => calls.received().length === 2);
    calls.answer(1, layoutOf("home"), ["hid-two"]);
    await undoReady();

    await click(undoButton());
    await settledUntil(() => calls.received().length === 3);
    calls.answer(2, layoutOf("home"), ["undid-two"]);
    await undoReady();
    await click(undoButton());
    await settledUntil(() => calls.received().length === 4);
    assert.deepEqual(calls.received().slice(2), [
      { input: { activityIds: ["hid-two"], workspace }, procedure: "activity.undo" },
      { input: { activityIds: ["hid-one"], workspace }, procedure: "activity.undo" },
    ]);
    calls.answer(3, layoutOf("home"), ["undid-one"]);
    await undoReady();
    assert.equal(undoButton().disabled, true, "an undo's own entries aren't undone in turn");
  });

  test("a reset undone from its toast leaves the toolbar nothing of it to undo again", async (t) => {
    const calls = holdCalls();
    const toaster = await mount(<Toaster />);
    t.onTestFinished(toaster.unmount);
    const { page, queryClient } = await mountWorkspace(t, { home: CHANGED });

    const undoReady = async () => {
      await settledUntil(() => queryClient.isMutating() === 0 && !page().undoing);
    };

    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      page().resetMine();
    });
    await settledUntil(() => calls.received().length === 1);
    calls.answer(0, layoutOf("home"), ["reset-1"]);
    await undoReady();
    assert.equal(undoButton().disabled, false);
    await settledUntil(() => buttonNamed("Undo", toaster.container) !== undefined);

    await click(buttonNamed("Undo", toaster.container));
    await settledUntil(() => calls.received().length === 2);
    assert.deepEqual(calls.received()[1], {
      input: { activityIds: ["reset-1"], workspace },
      procedure: "activity.undo",
    });
    calls.answer(1, CHANGED, ["undid-reset"]);
    await undoReady();
    assert.equal(undoButton().disabled, true, "the reset was undone already");
  });

  test("Undo is disabled until the viewer changes the page", async (t) => {
    const { page } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    assert.equal(undoButton().disabled, true);
  });

  test("Escape leaves the layout in edit mode, not one waiting for it", async (t) => {
    const { page, showPage, sidebar } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await showPage(false);
    await settled(() => {
      sidebar().dispatch({ type: "start" });
    });
    await showPage(true);

    await pressEscape();
    assert.deepEqual(sidebar().mode, BLOCKED);
    assert.deepEqual(page().mode, EDITING);
  });

  test("a change is saved for the viewer at once, and shows until the saved layout is read", async (t) => {
    const calls = holdCalls();
    const { page, stored } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    await settledUntil(() => calls.received().length === 1);
    assert.deepEqual(calls.received(), [update(HIDE_ONE)]);
    assert.equal(hiddenBy(page().layout, ONE), "me");
    assert.equal(page().layout.layers.me.customized, true);

    const saved = page().layout;
    calls.answer(0, saved);
    await settledUntil(() => stored()?.layers.me.customized === true && page().layout === stored());
    assert.deepEqual(page().layout, saved, "the page goes on to the saved layout");
  });

  test("changes go one at a time, in order; the page shows them all, and announces the last", async (t) => {
    const calls = holdCalls();
    const { page, stored } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      const { dispatch } = page();
      dispatch({ op: HIDE_ONE, type: "op" });
      dispatch({ op: HIDE_TWO, type: "op" });
    });
    await settledUntil(() => calls.received().length === 1);
    assert.equal(hiddenBy(page().layout, ONE), "me");
    assert.equal(hiddenBy(page().layout, TWO), "me");
    assert.equal(page().announcement, "Two hidden");

    calls.answer(0, layoutOf("home"));
    await settledUntil(() => calls.received().length === 2);
    assert.deepEqual(calls.received(), [update(HIDE_ONE), update(HIDE_TWO)]);
    calls.answer(1, layoutOf("home"));
    await settledUntil(() => page().layout === stored());
  });

  test("an action right after leaving finds edit mode over", async (t) => {
    const { page, queryClient } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      const { dispatch } = page();
      dispatch({ type: "stop" });
      dispatch({ op: HIDE_ONE, type: "op" });
    });
    assert.deepEqual(page().mode, VIEWING);
    assert.equal(queryClient.isMutating(), 0, "nothing is saved");
  });

  test("a move no editable section showed takes no focus from a later one", async (t) => {
    const calls = holdCalls();
    const { page, stored } = await mountWorkspace(t);
    await settled(() => {
      page().dispatch({ type: "start" });
    });
    await settled(() => {
      page().moveFocus.follow(ONE);
      page().dispatch({ op: HIDE_ONE, type: "op" });
    });
    let focused = false;
    page().moveFocus.mounted(ONE, {
      focus: () => {
        focused = true;
      },
    });
    assert.equal(focused, false);
    await settledUntil(() => calls.received().length === 1);
    calls.answer(0, layoutOf("home"));
    await settledUntil(() => page().layout === stored());
  });
});
