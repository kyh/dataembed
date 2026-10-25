import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { createRecord } from "@repo/service/agent-tools/create-record";
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { COPILOT_AUTHENTICATOR } from "@repo/service/agent-tools/copilot-auth";
import { queryRecords } from "@repo/service/agent-tools/query-records";
import { runAction } from "@repo/service/agent-tools/run-action";

import { callApprovalStatus } from "./copilot-tool";

const caller: CopilotCaller = {
  attributes: { organizationId: "org_approval_test", threadId: randomUUID() },
  authenticator: COPILOT_AUTHENTICATOR,
  principalId: "user_approval_test",
  principalType: "user",
};

describe("copilot approval", () => {
  test("a read-only plugin action runs without asking", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "web-search",
      input: { query: "acme" },
      pluginId: "web-search",
    });
    assert.equal(status, "not-applicable");
  });

  test("an action that can write waits for the person", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "run-column",
      pluginId: "ai-enrich",
      target: { attribute: "summary", object: "companies" },
    });
    assert.equal(status, "user-approval");
  });

  test("an unknown action waits for the person", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "no-such-action",
      pluginId: "web-search",
    });
    assert.equal(status, "user-approval");
  });

  test("input that doesn't parse waits for the person", async () => {
    assert.equal(
      await callApprovalStatus(runAction, caller, { actionId: "web-search" }),
      "user-approval",
    );
    assert.equal(await callApprovalStatus(runAction, caller), "user-approval");
  });

  test("an unverified caller fails closed", async () => {
    const status = await callApprovalStatus(runAction, null, {
      actionId: "web-search",
      pluginId: "web-search",
    });
    assert.equal(status, "user-approval");
  });

  test("tools without a per-call check follow whether they write", async () => {
    assert.equal(
      await callApprovalStatus(createRecord, caller, { object: "people", values: {} }),
      "user-approval",
    );
    assert.equal(
      await callApprovalStatus(queryRecords, caller, { object: "people" }),
      "not-applicable",
    );
  });
});
