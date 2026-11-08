import { mount, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Layout, LayoutContributionInfo } from "@repo/contract/layout/layout-schema";
import { keepOptions, resolveLayout } from "@repo/contract/layout/resolve-layout";
import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { LayoutEditorProvider, useLayoutEditor } from "./layout-editor";
import { isConfigurable } from "./section-frame";
import { Slot } from "./slot";

const workspace = "acme-k3x9q0";
const HOME = { surface: "home" } as const;
const EMPTY = { customized: false, doc: { items: {}, order: {} } };

const contribution = (id: string, title: string): LayoutContributionInfo => ({
  default: { order: 10, placed: true, slot: "home.main" },
  description: null,
  icon: "chart-line",
  id,
  optionsSchema: null,
  plugin: { audience: "everyone", id: "ws-pipeline", name: "Pipeline", origin: "workspace" },
  rank: 20,
  state: "available",
  title,
});

const PLUGIN: WorkspacePluginDetail = {
  audience: "everyone",
  description: "Open deals at a glance.",
  diagnostics: [],
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
  origin: "workspace",
  overridesEveryone: false,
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
    await settledUntil(() => container.textContent?.includes("isn't available") === true);
  });
});

describe("isConfigurable", () => {
  test("a workspace plugin's section takes no options; a bundled one's may", () => {
    const options = { properties: {}, type: "object" };
    const workspaceSection = {
      ...contribution("ws-pipeline/board", "Board"),
      optionsSchema: options,
    };
    assert.equal(isConfigurable(workspaceSection), false);
    const bundled: LayoutContributionInfo = {
      ...workspaceSection,
      id: "test/one",
      plugin: { id: "test", name: "Test", origin: "bundled", tier: "core" },
    };
    assert.equal(isConfigurable(bundled), true);
    assert.equal(isConfigurable({ ...bundled, optionsSchema: null }), false);
    assert.equal(isConfigurable(), false);
  });
});
