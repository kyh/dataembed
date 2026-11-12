import { buttonNamed, click, mount, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Suspense } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Toaster } from "@repo/ui/components/sonner";

import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { PluginDetail } from "./plugin-detail";

const workspace = "acme-k3x9q0";

const MINE: WorkspacePluginDetail = {
  description: "Deals by owner",
  diagnostics: [],
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
  origin: "workspace",
  panels: [],
  updatedAt: "2026-11-11T09:00:00.000Z",
  version: "mine",
};

const MEMBER: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "member", slug: workspace },
};

/** The server's answer to each procedure the page calls, by its path. */
const answerTo = (path: string) => {
  switch (path) {
    case "activity/undo": {
      return { activityIds: ["e2"] };
    }
    case "plugins/get": {
      return { plugin: MINE };
    }
    case "plugins/reset": {
      return { activityIds: ["e1"], kind: "removed" };
    }
    default: {
      return {};
    }
  }
};

describe("a workspace plugin's page", () => {
  test("Undo of a removal brings the page back with the plugin", async (t) => {
    const called: string[] = [];
    t.mock.method(globalThis, "fetch", (url: string) => {
      const path = url.split("/api/orpc/")[1] ?? "";
      called.push(path);
      return Promise.resolve(Response.json({ json: answerTo(path) }));
    });
    const queryClient = createQueryClient();
    const defaults = queryClient.getDefaultOptions();
    // No garbage-collection timer outlives the test, the dropped read's included.
    queryClient.setDefaultOptions({
      ...defaults,
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      queries: { ...defaults.queries, gcTime: Number.POSITIVE_INFINITY },
    });
    queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), MEMBER);
    queryClient.setQueryData(
      orpc.plugins.get.queryKey({ input: { pluginId: MINE.id, workspace } }),
      { plugin: MINE },
    );
    const toaster = await mount(<Toaster />);
    const page = await mount(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSlug value={workspace}>
          <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
            <Suspense fallback="Loading">
              <PluginDetail pluginId={MINE.id} />
            </Suspense>
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );
    t.after(async () => {
      await page.unmount();
      await toaster.unmount();
      queryClient.clear();
    });
    const removed = () => page.container.textContent?.startsWith("Plugin removed") === true;
    const shown = () => page.container.querySelector("h2")?.textContent?.includes(MINE.name);

    await click(buttonNamed("Reset", page.container));
    const asking = alertDialog.getSnapshot();
    assert.ok(asking.kind === "asking");
    await settled(() => asking.confirm());
    await settledUntil(removed);

    await click(buttonNamed("Undo", toaster.container));
    await settledUntil(() => shown() === true);
    assert.equal(removed(), false);
    assert.deepEqual(called, ["plugins/reset", "activity/undo", "plugins/get"]);
  });
});
