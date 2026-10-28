import assert from "node:assert/strict";
import { test } from "node:test";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient } from "@tanstack/react-query";

import type { ContractClient } from "@repo/contract";

import { cachedWorkspaceName } from "./cached-workspace-name";

// The app's own query keys, so the lookup is checked against what the pages cache.
const contractClient: ContractClient = createORPCClient(
  new RPCLink({ origin: "http://localhost", url: "/api/orpc" }),
);
const orpc = createTanstackQueryUtils(contractClient);

const summary = (id: string, name: string) => ({
  activity: [],
  dataSourceCount: 0,
  objectCount: 0,
  workspace: { id, name, role: "owner" as const, slug: id },
});

test("the name comes from workspace.get, then workspace.list", () => {
  const queryClient = new QueryClient();
  assert.equal(cachedWorkspaceName(queryClient, "ws-shared"), null);

  queryClient.setQueryData(orpc.workspace.list.queryKey({ input: {} }), {
    workspaces: [
      { current: false, id: "ws-shared", name: "Shared (listed)", role: "member", slug: "s" },
    ],
  });
  assert.equal(cachedWorkspaceName(queryClient, "ws-shared"), "Shared (listed)");

  queryClient.setQueryData(
    orpc.workspace.get.queryKey({ input: {} }),
    summary("ws-shared", "Shared"),
  );
  assert.equal(cachedWorkspaceName(queryClient, "ws-shared"), "Shared");
});

test("another workspace's data doesn't count", () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: {} }), summary("ws-own", "Own"));
  assert.equal(cachedWorkspaceName(queryClient, "ws-shared"), null);
});
