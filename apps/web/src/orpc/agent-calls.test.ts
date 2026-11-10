import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { AgentCall } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/procedure-path";

import { applyAgentCalls } from "./agent-calls";
import { orpc } from "./client";
import { createQueryClient } from "./query-client";

/** The workspace the page beside the copilot shows. */
const workspace = "acme-k3x9q0";

/** A read the page beside the copilot shows; `fetches` counts its requests after its load. */
const showRead = async (queryClient: QueryClient, queryKey: QueryKey) => {
  let fetches = 0;
  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      fetches += 1;
      return {};
    },
    queryKey,
  });
  observer.subscribe(() => null);
  await settle();
  return () => fetches - 1;
};

const stay = () => {
  throw new Error("Nothing here leaves the workspace");
};

const ran = (...paths: ProcedurePath[]): AgentCall[] =>
  paths.map((path) => ({ failed: false, path }));

describe("applyAgentCalls", () => {
  test("a finished write invalidates what its procedure declares; reads change nothing", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies", workspace } }),
    );
    const summary = await showRead(
      queryClient,
      orpc.workspace.get.queryKey({ input: { workspace } }),
    );
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "companies", workspace } }),
    );

    await applyAgentCalls(queryClient, ran(["records", "list"]), stay);
    assert.deepEqual([list(), summary(), schema()], [0, 0, 0]);

    await applyAgentCalls(queryClient, ran(["records", "update"]), stay);
    assert.deepEqual([list(), summary(), schema()], [1, 0, 0]);

    await applyAgentCalls(queryClient, ran(["attributes", "update"]), stay);
    assert.deepEqual([list(), summary(), schema()], [2, 0, 1]);

    // Calls that invalidate the same reads read them once.
    await applyAgentCalls(queryClient, ran(["records", "update"], ["records", "create"]), stay);
    assert.deepEqual([list(), summary(), schema()], [3, 0, 1]);
  });

  test("a call that left the workspace leaves it, and refreshes nothing", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies", workspace } }),
    );
    let left = 0;
    await applyAgentCalls(queryClient, ran(["records", "update"], ["workspace", "leave"]), () => {
      left += 1;
    });
    assert.deepEqual([left, list()], [1, 0]);
  });

  test("a failed call stays in the workspace, whatever it would have done, and refreshes what it declares", async () => {
    const queryClient = createQueryClient();
    const summary = await showRead(
      queryClient,
      orpc.workspace.get.queryKey({ input: { workspace } }),
    );
    await applyAgentCalls(
      queryClient,
      [
        { failed: true, path: ["workspace", "delete"] },
        { failed: true, path: ["workspace", "leave"] },
      ],
      stay,
    );
    assert.equal(summary(), 1);
  });
});
