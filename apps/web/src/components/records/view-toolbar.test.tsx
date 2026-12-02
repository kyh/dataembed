import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { View } from "@repo/contract/view/view-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { buttonNamed, mount, settled, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { rpc, server } from "#/test/msw.ts";

import { useViewCustomization } from "./use-view-customization.ts";
import type { ViewSaveOutcome, ViewSaveStatus } from "./view-edits.ts";
import { ViewSaveChip } from "./view-toolbar.tsx";

const ignore = () => {};

const chip = (status: ViewSaveStatus, mine: readonly string[] = []) =>
  renderToStaticMarkup(
    <ViewSaveChip
      mine={mine}
      pending={false}
      status={status}
      onDiscard={ignore}
      onReset={ignore}
      onRetry={ignore}
      onSaveForEveryone={ignore}
    />,
  );

describe("the view's save chip", () => {
  test("shows nothing while the draft is the view's own, saved or on its way", () => {
    assert.equal(chip({ kind: "saved" }), "");
    assert.equal(chip({ kind: "pending" }), "");
  });

  test("shows Just me once the viewer's own layer changes the view", () => {
    assert.match(chip({ kind: "saved" }, ["rowHeight"]), /Just me/u);
    assert.match(chip({ kind: "pending" }, ["rowHeight"]), /Just me/u);
  });

  test("a refused save says Not saved, why, and offers Retry and Discard instead", () => {
    const failed = chip({ kind: "failed", reason: "Network error" }, ["rowHeight"]);
    assert.match(failed, /Not saved/u);
    assert.match(failed, /aria-label="Not saved: Network error"/u);
    assert.match(failed, />Retry</u);
    assert.match(failed, />Discard</u);
    assert.doesNotMatch(failed, /Just me/u);
  });

  test("a retry says it is saving, with nothing to click meanwhile", () => {
    const retrying = chip({ kind: "retrying" }, ["rowHeight"]);
    assert.match(retrying, /Not saved/u);
    assert.match(retrying, /Saving…/u);
    assert.doesNotMatch(retrying, /Retry|Discard|<button/u);
  });
});

const workspace = "acme-k3x9q0";

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: workspace },
};

const VIEW = { id: "v1", mine: ["rowHeight"], objectId: "o1" };

const SHARED: View = {
  config: emptyViewConfig(),
  id: VIEW.id,
  mine: [],
  name: "Pipeline",
  objectId: VIEW.objectId,
  position: 0,
  type: "table",
  typeState: "available",
};

const nothingToFlush = async () => await Promise.resolve<ViewSaveOutcome>("saved");

const WiredChip = ({ flush }: { flush: () => Promise<ViewSaveOutcome> }) => {
  const { mine, pending, reset, saveForEveryone } = useViewCustomization(VIEW, flush);

  return (
    <ViewSaveChip
      mine={mine}
      pending={pending}
      status={{ kind: "saved" }}
      onDiscard={ignore}
      onReset={() => {
        reset();
      }}
      onRetry={ignore}
      onSaveForEveryone={saveForEveryone}
    />
  );
};

const mountChip = async (t: TestContext, flush: () => Promise<ViewSaveOutcome>) => {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  queryClient.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace } }), ADMIN);

  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
          <WiredChip flush={flush} />
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await page.unmount();
    queryClient.clear();
  });
  const reset = buttonNamed("Reset", page.container);
  const share = buttonNamed("Save for everyone", page.container);
  assert.ok(reset && share, "a Reset and a Save for everyone button");

  return { reset, share };
};

describe("the view's Just me chip", () => {
  test("offers neither Reset nor Save for everyone while one is on its way", async (t) => {
    const answer = Promise.withResolvers<Response>();
    server.use(rpc("views", "update", async () => await answer.promise));
    const { reset, share } = await mountChip(t, nothingToFlush);

    await settled(() => {
      reset.click();
    });
    await settledUntil(() => reset.disabled);
    assert.ok(share.disabled, "Save for everyone waits too");

    await settled(() => {
      answer.resolve(Response.json({ json: { activityIds: [] } }));
    });
    await settledUntil(() => !reset.disabled);
    assert.equal(share.disabled, false);
  });

  test("offers neither from the click on, while the draft is saved first", async (t) => {
    const sent: string[] = [];
    server.use(
      rpc("views", "saveForEveryone", () => {
        sent.push("views.saveForEveryone");

        return HttpResponse.json({ json: { activityIds: [], view: SHARED } });
      }),
    );
    const flushed = Promise.withResolvers<ViewSaveOutcome>();
    const { reset, share } = await mountChip(t, async () => await flushed.promise);

    await settled(() => {
      share.click();
    });
    await settledUntil(() => share.disabled);
    assert.ok(reset.disabled, "Reset waits too");
    await settled(() => {
      reset.click();
    });
    assert.deepEqual(sent, [], "nothing is written before the draft is saved");

    await settled(() => {
      flushed.resolve("saved");
    });
    await settledUntil(() => !share.disabled);
    assert.deepEqual(sent, ["views.saveForEveryone"]);
  });
});
