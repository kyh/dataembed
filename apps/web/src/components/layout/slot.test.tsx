import { mount, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type {
  Layout,
  LayoutContributionInfo,
  ResolvedSection,
  ResolvedSlot,
} from "@repo/contract/layout/layout-schema";
import { keepOptions, section } from "@repo/contract/layout/layout.fixture";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";
import { SLOT_IDS } from "@repo/contract/plugin/slots";
import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { arrayMove } from "@repo/ui/components/sortable";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { LayoutEditorProvider, useLayoutEditor } from "./layout-editor";
import { previewLayout } from "./layout-preview";
import { optionsEditorOf } from "./section-frame";
import { dragMoveOf, editLayoutOf, shownSectionIds, Slot } from "./slot";

const workspace = "acme-k3x9q0";
const HOME = { surface: "home" } as const;
const EMPTY = { customized: false, doc: { items: {}, order: {} } };

const contribution = (id: string, title: string) =>
  section(id, { order: 10, slot: "home.main", title });

const PLUGIN: WorkspacePluginDetail = {
  description: "Open deals at a glance.",
  diagnostics: [],
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
  origin: "workspace",
  panels: [
    {
      body: { kind: "spec", spec: { root: { text: "Open deals", type: "heading" } } },
      icon: "chart-line",
      id: "board",
      slot: "home.main",
      title: "Board",
    },
  ],
  updatedAt: "2026-11-01T00:00:00.000Z",
  version: "everyone",
};

const homeOf = (contributions: LayoutContributionInfo[]): Layout => ({
  contributions,
  layers: { everyone: EMPTY, me: EMPTY },
  object: null,
  surface: "home",
  ...resolveLayout({
    contributions,
    layers: { everyone: EMPTY.doc, me: EMPTY.doc },
    parseOptions: keepOptions,
    surface: "home",
  }),
});

/** The shell reads it before any page: whether the viewer may share a layout comes from it. */
const MEMBER: WorkspaceSummary = {
  dataSourceCount: 0,
  objectCount: 0,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "member", slug: workspace },
};

const Home = () => {
  const editor = useLayoutEditor(HOME, keepOptions);
  return (
    <LayoutEditorProvider editor={editor}>
      <Slot context={{}} slot="home.main" />
    </LayoutEditorProvider>
  );
};

/** The home page's main slot, with `layout` and the plugin as the server would answer them. */
const mountHome = async (t: TestContext, layout: Layout) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  queryClient.setQueryData(orpc.layouts.get.queryKey({ input: { ...HOME, workspace } }), {
    layout,
  });
  queryClient.setQueryData(
    orpc.plugins.get.queryKey({ input: { pluginId: PLUGIN.id, workspace } }),
    { plugin: PLUGIN },
  );
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), MEMBER);
  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
          <Home />
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );
  t.after(async () => {
    await page.unmount();
    queryClient.clear();
  });
  return page.container;
};

describe("a slot", () => {
  test("draws a workspace plugin's section from its stored panel", async (t) => {
    const container = await mountHome(t, homeOf([contribution("ws-pipeline/board", "Board")]));
    await settledUntil(() => container.textContent?.includes("Open deals") === true);
    assert.match(container.textContent ?? "", /Board/u);
  });

  test("says so where the plugin no longer has the panel", async (t) => {
    const container = await mountHome(t, homeOf([contribution("ws-pipeline/gone", "Gone")]));
    await settledUntil(
      () => container.textContent?.includes("Gone was removed from its plugin.") === true,
    );
  });
});

const resolved = (id: string, shown: boolean): ResolvedSection => ({
  hiddenBy: shown ? null : "me",
  icon: "list",
  id,
  options: {},
  optionsFrom: "default",
  pluginId: id.split("/")[0] ?? "",
  setBy: "default",
  shown,
  state: "available",
  title: id,
});

const mainSectionsOf = ({ slots }: Layout) =>
  slots.find((slot) => slot.slot === "home.main")?.sections ?? [];

describe("a slot in edit mode", () => {
  test("lays the record page's tabs out as a row of chips that move left and right", () => {
    // Their menu moves them left and right, so a drag and the arrow keys do too.
    assert.equal(editLayoutOf("record.tabs").orientation, "horizontal");
    assert.doesNotMatch(editLayoutOf("record.tabs").className, /flex-col/u);
  });

  test("lays every other slot out as a column that moves up and down", () => {
    for (const slot of SLOT_IDS.filter((id) => id !== "record.tabs")) {
      assert.equal(editLayoutOf(slot).orientation, "vertical", slot);
    }
  });

  test("sends a drag as the move that leaves its section where it was dropped", () => {
    const layout = homeOf(
      ["one", "two", "three", "four"].map((title, index) =>
        section(`test/${title}`, { order: index, slot: "home.main", title }),
      ),
    );
    const sections = mainSectionsOf(layout);
    const ids = sections.map(({ id }) => id);
    assert.equal(ids.length, 4);
    // A drag always ends on another section.
    const drags = [...ids.keys()].flatMap((from) =>
      [...ids.keys()].filter((to) => to !== from).map((to) => ({ from, to })),
    );
    for (const drag of drags) {
      const op = dragMoveOf(sections, drag);
      assert.ok(op, `${drag.from} to ${drag.to}`);
      const moved = previewLayout(layout, [op], keepOptions);
      assert.ok(moved.ok, `${drag.from} to ${drag.to}`);
      assert.deepEqual(
        mainSectionsOf(moved.layout).map(({ id }) => id),
        arrayMove(ids, drag.from, drag.to),
        `${drag.from} to ${drag.to}`,
      );
    }
  });
});

describe("the sections a layout shows", () => {
  test("lists the shown ones in page order, slot by slot, and leaves out the hidden", () => {
    const slots: ResolvedSlot[] = [
      {
        occupant: null,
        sections: [resolved("core-record/fields", true), resolved("core-record/related", false)],
        slot: "record.aside",
      },
      { occupant: null, sections: [resolved("core-record/activity", true)], slot: "record.tabs" },
    ];
    assert.deepEqual(shownSectionIds({ slots }), ["core-record/fields", "core-record/activity"]);
  });
});

describe("optionsEditorOf", () => {
  test("a workspace plugin's section takes no options; a bundled one's may", () => {
    const options = { properties: { limit: { type: "integer" } }, type: "object" };
    const workspaceSection = {
      ...contribution("ws-pipeline/board", "Board"),
      optionsSchema: options,
    };
    assert.equal(optionsEditorOf(workspaceSection), null);
    const bundled: LayoutContributionInfo = {
      ...workspaceSection,
      id: "test/one",
      plugin: { id: "test", name: "Test", origin: "bundled", tier: "core" },
    };
    assert.deepEqual(optionsEditorOf(bundled), { kind: "schema", schema: options });
    assert.equal(optionsEditorOf({ ...bundled, optionsSchema: null }), null);
    const gone = [bundled].find((candidate) => candidate.id === "test/gone");
    assert.equal(optionsEditorOf(gone), null, "a section the layout no longer has");
  });

  test("a schema with no field it can edit opens no sheet", () => {
    const bundled: LayoutContributionInfo = {
      ...contribution("test/one", "One"),
      optionsSchema: { properties: {}, type: "object" },
    };
    assert.equal(optionsEditorOf(bundled), null);
  });
});
