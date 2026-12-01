import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AgentCall } from "@repo/contract/agent-catalog";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";

import { createQueryClient } from "#/orpc/query-client.ts";

import { applyApprovedCall } from "./approved-call.ts";

const routed = async (call: AgentCall) => {
  const navigations: string[] = [];

  await applyApprovedCall(createQueryClient(), call, {
    refresh: () => {
      navigations.push("refresh");
    },
    replace: (href) => {
      navigations.push(href);
    },
  });

  return navigations;
};

describe("applyApprovedCall", () => {
  test("an approved workspace delete takes the approver to the app's entry", async () => {
    assert.deepEqual(await routed({ failed: false, path: ["workspaces", "delete"] }), [
      APP_ENTRY_PATH,
    ]);
  });

  test("an approved leave took out whoever asked, so the approver's page refreshes", async () => {
    assert.deepEqual(await routed({ failed: false, path: ["workspaces", "leave"] }), ["refresh"]);
  });

  test("a delete that failed stays, and anything else only refreshes what it declares", async () => {
    assert.deepEqual(await routed({ failed: true, path: ["workspaces", "delete"] }), []);
    assert.deepEqual(await routed({ failed: false, path: ["records", "delete"] }), []);
  });
});
