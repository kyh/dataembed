import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AgentCall } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/procedure-path";

import { applyAgentCalls } from "./agent-calls.ts";
import { orpc } from "./client.ts";
import { showRead } from "./query-client.test-utils.ts";
import { createQueryClient } from "./query-client.ts";

const workspace = "acme-k3x9q0";

const stay = () => {
  throw new Error("Nothing here leaves the workspace");
};

const ran = (...paths: ProcedurePath[]) =>
  paths.map((path) => ({ failed: false, path })) satisfies AgentCall[];

describe("applyAgentCalls", () => {
  test("a finished write invalidates what its procedure declares; reads change nothing", async () => {
    const queryClient = createQueryClient();

    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies", workspace } }),
    );

    const summary = await showRead(
      queryClient,
      orpc.workspaces.get.queryKey({ input: { workspace } }),
    );

    const detail = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "companies", workspace } }),
    );

    await applyAgentCalls(queryClient, ran(["records", "list"]), stay);
    assert.deepEqual([list.fetches(), summary.fetches(), detail.fetches()], [0, 0, 0]);

    await applyAgentCalls(queryClient, ran(["records", "update"]), stay);
    assert.deepEqual([list.fetches(), summary.fetches(), detail.fetches()], [1, 0, 0]);

    await applyAgentCalls(queryClient, ran(["fields", "update"]), stay);
    assert.deepEqual([list.fetches(), summary.fetches(), detail.fetches()], [2, 0, 1]);

    await applyAgentCalls(queryClient, ran(["records", "update"], ["records", "create"]), stay);
    assert.deepEqual([list.fetches(), summary.fetches(), detail.fetches()], [3, 0, 1]);
  });

  test("a call that left the workspace leaves it, and refreshes nothing", async () => {
    const queryClient = createQueryClient();

    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies", workspace } }),
    );

    let left = 0;
    await applyAgentCalls(queryClient, ran(["records", "update"], ["workspaces", "leave"]), () => {
      left += 1;
    });
    assert.deepEqual([left, list.fetches()], [1, 0]);
  });

  test("a failed call stays in the workspace, whatever it would have done, and refreshes what it declares", async () => {
    const queryClient = createQueryClient();

    const summary = await showRead(
      queryClient,
      orpc.workspaces.get.queryKey({ input: { workspace } }),
    );

    await applyAgentCalls(
      queryClient,
      [
        { failed: true, path: ["workspaces", "delete"] },
        { failed: true, path: ["workspaces", "leave"] },
      ],
      stay,
    );
    assert.equal(summary.fetches(), 1);
  });
});
