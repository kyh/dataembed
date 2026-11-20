import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MutationOptions } from "@tanstack/react-query";

import type { Approval } from "@repo/contract/approval/approval-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";

import { CallBlock } from "./thread-items";

const HELD_KEY = ["approvals", "get", "a1"];

const pendingWith = (decide: Extract<Approval, { status: "pending" }>["decide"]) =>
  ({
    agentSessionId: "s1",
    createdAt: "2026-11-09T10:00:00Z",
    decide,
    expiresAt: "2026-11-10T10:00:00Z",
    id: "a1",
    input: { name: "Renamed" },
    procedure: "workspace.rename",
    requester: { kind: "agent", label: "Copilot via Rae" },
    status: "pending",
    summary: "Rename the workspace",
    targets: null,
  }) satisfies Approval;

const mutation = (options: MutationOptions = {}) => ({
  ...options,
  mutationFn: () => Promise.resolve(null),
});

const orpc = new Proxy(fakeHost().orpc, {
  get: (_utils, namespace) =>
    namespace === "approvals"
      ? {
          approve: { mutationOptions: mutation },
          get: { queryOptions: () => ({ queryFn: () => null, queryKey: HELD_KEY }) },
          reject: { mutationOptions: mutation },
        }
      : undefined,
});

const buttonsOn = (approval: Approval) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(HELD_KEY, { approval });

  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={fakeHost({ orpc })}>
        <CallBlock
          call={{
            id: "c1",
            input: {},
            name: "workspace_rename",
            runner: "dataembed",
            step: { approvalId: "a1", kind: "held" },
          }}
        />
      </PluginHostContext>
    </QueryClientProvider>,
  );

  return [...html.matchAll(/<button[^>]*>(?<label>[^<]*)/gu)].map((match) => match.groups?.label);
};

const REFUSED = { ok: false, reason: "Only a workspace owner can do this." } as const;

describe("a held call", () => {
  test("offers Deny to whoever may deny it, and Allow only to whoever may allow it", () => {
    assert.deepEqual(buttonsOn(pendingWith({ approve: { ok: true }, reject: { ok: true } })), [
      "Deny",
      "Always allow",
      "Allow once",
    ]);
    assert.deepEqual(buttonsOn(pendingWith({ approve: REFUSED, reject: { ok: true } })), ["Deny"]);
    assert.deepEqual(buttonsOn(pendingWith({ approve: REFUSED, reject: REFUSED })), []);
  });
});
