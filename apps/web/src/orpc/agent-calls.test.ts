import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { applyAgentCalls, leavesWorkspace } from "./agent-calls";
import { orpc } from "./client";
import { createQueryClient } from "./query-client";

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

describe("leavesWorkspace", () => {
  test("leaving or deleting the workspace takes the person out of it; nothing else does", () => {
    assert.equal(leavesWorkspace(["workspace", "leave"]), true);
    assert.equal(leavesWorkspace(["workspace", "delete"]), true);
    assert.equal(leavesWorkspace(["workspace", "rename"]), false);
    assert.equal(leavesWorkspace(["workspace", "members"]), false);
    assert.equal(leavesWorkspace(["not", "a_procedure"]), false);
  });
});

describe("applyAgentCalls", () => {
  test("a finished write refreshes what its procedure's mutation would; reads change nothing", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies" } }),
    );
    const summary = await showRead(queryClient, orpc.workspace.get.queryKey({ input: {} }));
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "companies" } }),
    );

    await applyAgentCalls(
      queryClient,
      [{ input: { object: "companies" }, path: ["records", "list"] }],
      stay,
    );
    assert.deepEqual([list(), summary(), schema()], [0, 0, 0]);

    await applyAgentCalls(
      queryClient,
      [
        {
          input: { object: "companies", recordId: "7", values: { name: "Acme" } },
          path: ["records", "update"],
        },
      ],
      stay,
    );
    assert.deepEqual([list(), summary(), schema()], [1, 0, 0]);

    await applyAgentCalls(
      queryClient,
      [
        {
          input: { attribute: "region", config: { currency: "EUR" }, object: "companies" },
          path: ["attributes", "update"],
        },
      ],
      stay,
    );
    assert.deepEqual([list(), summary(), schema()], [2, 0, 1]);
  });

  test("a call that left the workspace leaves it, and refreshes nothing", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies" } }),
    );
    let left = 0;
    await applyAgentCalls(
      queryClient,
      [
        { input: { object: "companies", recordId: "7", values: {} }, path: ["records", "update"] },
        { input: {}, path: ["workspace", "leave"] },
      ],
      () => {
        left += 1;
      },
    );
    assert.deepEqual([left, list()], [1, 0]);
  });
});
