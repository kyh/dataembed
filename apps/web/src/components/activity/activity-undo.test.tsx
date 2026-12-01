import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { UndoState } from "@repo/contract/activity/activity-schema";
import { click, mount, settledUntil } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";
import { z } from "zod";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { fakeFetch } from "#/test/fake-fetch.ts";

import { ActivityUndo } from "./activity-undo.tsx";

const workspace = "acme-k3x9q0";

const rpcSchema = z.object({ json: z.unknown() });

const serve = () => {
  const calls: { input: unknown; procedure: string }[] = [];
  fakeFetch(async (url: string, init: RequestInit) => {
    calls.push({
      input: rpcSchema.parse(await new Response(init.body).json()).json,
      procedure: url.split("/").slice(-2).join("."),
    });

    return await Promise.resolve(Response.json({ json: { activityIds: [] } }));
  });

  return calls;
};

const show = async (t: TestContext, undo: UndoState) => {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Infinity, retry: false },
  });

  const page = await mount(
    <QueryClientProvider client={queryClient}>
      <WorkspaceSlug value={workspace}>
        <ActivityUndo entry={{ id: "e1", undo }} />
      </WorkspaceSlug>
    </QueryClientProvider>,
  );

  t.onTestFinished(async () => {
    await page.unmount();
    queryClient.clear();
  });

  return {
    container: page.container,
    idle: async () => {
      await settledUntil(() => queryClient.isMutating() === 0);
    },
  };
};

describe("an activity entry's undo control", () => {
  test("an undoable entry's Undo undoes it", async (t) => {
    const calls = serve();
    const { container, idle } = await show(t, { state: "undoable" });
    await click(container.querySelector("button"));
    await settledUntil(() => calls.length === 1);
    assert.deepEqual(calls, [
      { input: { activityIds: ["e1"], workspace }, procedure: "activity.undo" },
    ]);
    await idle();
  });

  test("an undone entry says who undid it", async (t) => {
    const { container } = await show(t, {
      by: { actorName: "Owen", createdAt: "2026-11-08T09:00:00.000Z", id: "e2" },
      state: "undone",
    });

    assert.equal(container.textContent, "Undone by Owen");
    assert.equal(container.querySelector("button"), null);
  });

  test("a refused entry shows nothing", async (t) => {
    const { container } = await show(t, {
      code: "final",
      reason: "A note isn't a change to undo.",
      state: "refused",
    });

    assert.equal(container.textContent, "");
  });
});
