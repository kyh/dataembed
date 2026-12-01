import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Approval } from "@repo/contract/approval/approval-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MutationOptions } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";

import { CallBlock } from "./thread-items.tsx";

const HELD_KEY = ["approvals", "get", "a1"];

const APPROVE_KEY = ["approvals", "approve"];

const pendingWith = (decide: Extract<Approval, { status: "pending" }>["decide"]) =>
  ({
    affectedRecords: null,
    agentSessionId: "s1",
    createdAt: "2026-11-09T10:00:00Z",
    decide,
    expiresAt: "2026-11-10T10:00:00Z",
    id: "a1",
    input: { name: "Renamed" },
    procedure: "workspaces.setName",
    requester: { kind: "agent_session", label: "Copilot via Rae" },
    status: "pending",
    summary: "Rename the workspace",
  }) satisfies Approval;

const mutation = (options: MutationOptions = {}) => ({
  ...options,
  mutationFn: async () => await Promise.resolve(null),
});

const orpc = new Proxy(fakeHost().orpc, {
  get: (_utils, namespace) =>
    namespace === "approvals"
      ? {
          approve: {
            mutationKey: () => APPROVE_KEY,
            mutationOptions: (options: MutationOptions = {}) =>
              mutation({ ...options, mutationKey: APPROVE_KEY }),
          },
          get: { queryOptions: () => ({ queryFn: () => null, queryKey: HELD_KEY }) },
          reject: { mutationKey: () => ["approvals", "reject"], mutationOptions: mutation },
        }
      : undefined,
});

const buttonsOn = (approval: Approval, queryClient = new QueryClient()) => {
  queryClient.setQueryData(HELD_KEY, { approval });

  const html = renderToString(
    <QueryClientProvider client={queryClient}>
      <PluginHostContext value={fakeHost({ orpc })}>
        <CallBlock
          call={{
            id: "c1",
            input: {},
            name: "workspaces_set_name",
            runner: "dataembed",
            step: { approvalId: "a1", kind: "held" },
          }}
        />
      </PluginHostContext>
    </QueryClientProvider>,
  );

  return [...html.matchAll(/<button(?<attributes>[^>]*)>(?<inner>.*?)<\/button>/gu)].map(
    (match) => {
      const label = match.groups?.inner?.replaceAll(/<[^>]*>/gu, "") ?? "";

      const locked = /\s(?:disabled=""|aria-disabled="true")/u.test(match.groups?.attributes ?? "");

      return locked ? `${label} (locked)` : label;
    },
  );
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

  test("locks while a decision on it sent from elsewhere is on its way", () => {
    const approval = "0b5f8f4e-6c1a-4d8e-9a57-3f1f2b6c9d10";
    const queryClient = new QueryClient();

    queryClient.getMutationCache().build(
      queryClient,
      { mutationKey: APPROVE_KEY },
      {
        context: undefined,
        data: undefined,
        error: null,
        failureCount: 0,
        failureReason: null,
        isPaused: false,
        status: "pending",
        submittedAt: 0,
        variables: { always: false, approvalId: approval, workspace: "workspace" },
      },
    );

    const held = { ...pendingWith({ approve: { ok: true }, reject: { ok: true } }), id: approval };

    assert.deepEqual(buttonsOn(held, queryClient), [
      "Deny (locked)",
      "Always allow (locked)",
      "Allow once (locked)",
    ]);
  });
});
