import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { Toaster } from "@repo/ui/components/sonner";
import { buttonNamed, click, mount, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { Suspense } from "react";
import { describe, test } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { server } from "#/test/msw.ts";

import { PluginDetail } from "./plugin-detail.tsx";

const workspace = "acme-k3x9q0";

const MINE: WorkspacePluginDetail = {
  description: "Deals by owner",
  diagnostics: [],
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
  origin: "workspace",
  pages: [],
  panels: [],
  templates: [],
  themes: [],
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
    server.use(
      http.post("*/api/orpc/:namespace/:procedure", ({ params }) => {
        const path = `${String(params.namespace)}/${String(params.procedure)}`;
        called.push(path);

        return HttpResponse.json({ json: answerTo(path) });
      }),
    );
    const queryClient = createQueryClient();
    const defaults = queryClient.getDefaultOptions();
    queryClient.setDefaultOptions({
      ...defaults,
      mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      queries: { ...defaults.queries, gcTime: Number.POSITIVE_INFINITY },
    });
    queryClient.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace } }), MEMBER);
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

    t.onTestFinished(async () => {
      await page.unmount();
      await toaster.unmount();
      queryClient.clear();
    });
    const removed = () => page.container.textContent?.startsWith("Plugin removed");
    const shown = () => page.container.querySelector("h2")?.textContent?.includes(MINE.name);

    await click(buttonNamed("Reset", page.container));
    await settledUntil(removed);

    await click(buttonNamed("Undo", toaster.container));
    await settledUntil(() => shown() === true);
    assert.equal(removed(), false);
    assert.deepEqual(called, ["plugins/reset", "activity/undo", "plugins/get"]);
  });
});
