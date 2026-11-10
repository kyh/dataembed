import { click, mount, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";

import type { UndoState } from "@repo/contract/activity/activity-schema";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { createQueryClient } from "@/orpc/query-client";

import { ActivityUndo } from "./activity-undo";

const workspace = "acme-k3x9q0";

const rpcSchema = z.object({ json: z.unknown() });

/** A server answering every call with no entries: the procedure and input of each call. */
const serve = async (t: TestContext) => {
  const calls: { input: unknown; procedure: string }[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      const procedure = (request.url ?? "").split("/").slice(-2).join(".");
      if (procedure !== "activity.list") {
        calls.push({ input: rpcSchema.parse(JSON.parse(body)).json, procedure });
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ json: { activityIds: [], entries: [], nextCursor: null } }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  window.location.assign(`http://127.0.0.1:${port}`);
  return calls;
};

const show = async (t: TestContext, undo: UndoState) => {
  const queryClient = createQueryClient();
  // No garbage-collection timer is left to keep the test process alive.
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
  t.after(async () => {
    await page.unmount();
    queryClient.clear();
  });
  return {
    container: page.container,
    idle: () => settledUntil(() => queryClient.isMutating() === 0),
  };
};

describe("an activity entry's undo control", () => {
  test("an undoable entry's Undo undoes it", async (t) => {
    const calls = await serve(t);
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
