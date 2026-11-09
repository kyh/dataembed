/**
 * The approvals gate as the e2e meets it: an irreversible call by a key or a connected app doesn't
 * run but waits for an owner or admin (`agent/approval-requests.ts`). The run approves it in the
 * app as the workspace's owner or an admin, and the agent that asked reads what it answered
 * (`approvals_get`).
 */
import assert from "node:assert/strict";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { pendingApprovalIdIn } from "@repo/service/agent-tools/tool-errors";
import { z } from "zod";

import type { Agent } from "./agents";
import { callOk } from "./agents";
import type { Person } from "./people";
import { rpcOk } from "./people";

/** Who approves the run's irreversible calls: an owner or admin where they were made. */
export interface Approver {
  person: Person;
  workspace: string;
}

const decidedOf = z.object({
  approval: z.object({ error: z.string().nullable(), status: z.literal("approved") }),
});
const answeredOf = z.object({
  approval: z.object({ error: z.string().nullable(), result: jsonValueSchema.nullable() }),
});

/** An irreversible call the gate holds: the approval it waits as, which its tool error names. */
export const callHeld = async (agent: Agent, name: string, args: JsonObject = {}) => {
  const outcome = await agent.call(name, args);
  const approval = outcome.isError ? pendingApprovalIdIn(outcome.text) : null;
  assert.ok(approval, `${agent.label} ${name} should wait for approval: ${outcome.text}`);
  return approval;
};

/** Approves `approval` as `approver`, which runs it: why the change failed, or null. */
export const approve = async (approver: Approver, approval: string) => {
  const decided = await rpcOk(
    approver.person,
    "approvals/approve",
    { approval },
    decidedOf,
    approver.workspace,
  );
  return decided.approval.error;
};

/** An irreversible call held, approved and run: what it answered, as the agent reads it back. */
export const callApproved = async (
  approver: Approver,
  agent: Agent,
  name: string,
  args: JsonObject = {},
): Promise<JsonValue> => {
  const approval = await callHeld(agent, name, args);
  const error = await approve(approver, approval);
  assert.equal(error, null, `${agent.label} ${name}, approved, failed: ${error}`);
  const answer = answeredOf.parse(await callOk(agent, "approvals_get", { approval }));
  return answer.approval.result;
};

/** An irreversible call held and approved that fails as it runs: its error, matching `pattern`. */
export const callApprovedFails = async (
  approver: Approver,
  agent: Agent,
  name: string,
  args: JsonObject,
  pattern: RegExp,
) => {
  const error = await approve(approver, await callHeld(agent, name, args));
  assert.match(error ?? "", pattern, `${agent.label} ${name}, approved`);
  return error;
};
