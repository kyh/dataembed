import { buttonNamed, mount, settled, settledUntil } from "@/test/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";

import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { useViewCustomization } from "./use-view-customization";
import type { ViewSaveOutcome, ViewSaveStatus } from "./use-view-layer";
import { ViewSaveChip, YoursMarker } from "./view-toolbar";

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

describe("a Yours marker", () => {
  test("names the part it resets", () => {
    const marker = renderToStaticMarkup(<YoursMarker part="filter" onReset={ignore} />);
    assert.match(marker, /Yours/u);
    assert.match(marker, /aria-label="Reset the filter to everyone&#x27;s"/u);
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

const nothingToFlush = () => Promise.resolve<ViewSaveOutcome>("saved");

const WiredChip = ({ flush }: { flush: () => Promise<ViewSaveOutcome> }) => {
  const { mine, pending, reset, saveForEveryone } = useViewCustomization(VIEW, flush);

  return (
    <ViewSaveChip
      mine={mine}
      pending={pending}
      status={{ kind: "saved" }}
      onDiscard={ignore}
      onReset={() => reset()}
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
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), ADMIN);

  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
          <WiredChip flush={flush} />
        </PluginHostContext>
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.after(async () => {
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
    t.mock.method(globalThis, "fetch", () => answer.promise);
    const { reset, share } = await mountChip(t, nothingToFlush);

    await settled(() => reset.click());
    await settledUntil(() => reset.disabled);
    assert.ok(share.disabled, "Save for everyone waits too");

    await settled(() => answer.resolve(Response.json({ json: { activityIds: [] } })));
    await settledUntil(() => !reset.disabled);
    assert.equal(share.disabled, false);
  });

  test("offers neither from the click on, while the draft is saved first", async (t) => {
    const sent: string[] = [];
    t.mock.method(globalThis, "fetch", (url: string) => {
      sent.push(new URL(url).pathname);

      return Promise.resolve(Response.json({ json: { activityIds: [] } }));
    });
    const flushed = Promise.withResolvers<ViewSaveOutcome>();
    const { reset, share } = await mountChip(t, () => flushed.promise);

    await settled(() => share.click());
    await settledUntil(() => share.disabled);
    assert.ok(reset.disabled, "Reset waits too");
    await settled(() => reset.click());
    assert.deepEqual(sent, [], "nothing is written before the draft is saved");

    await settled(() => flushed.resolve("saved"));
    await settledUntil(() => !share.disabled);
    assert.deepEqual(sent, ["/api/orpc/views/saveForEveryone"]);
  });
});
