import assert from "node:assert/strict";

import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

import type { Agent } from "./agents";
import { callOk } from "./agents";
import type { Person } from "./people";
import { api } from "./people";

export interface Approver {
  person: Person;
  workspace: string;
}

const answeredOf = z.object({
  approval: z.object({
    run: z.object({ result: jsonValueSchema.optional(), state: z.literal("succeeded") }),
  }),
});

/** An irreversible call the gate holds: the approval it waits as, which its tool error names. */
export const callHeld = async (agent: Agent, name: string, args: JsonObject = {}) => {
  const outcome = await agent.call(name, args);
  const approval = outcome.isError ? outcome.approval : null;
  assert.ok(approval, `${agent.label} ${name} should wait for approval: ${outcome.text}`);

  return approval;
};

/**
 * Approves `approvalId` as `approver`, which runs it: why the change failed, or null. `always` also
 * lets the agent that asked make that call again without asking.
 */
export const approve = async (
  approver: Approver,
  approvalId: string,
  { always = false }: { always?: boolean } = {},
) => {
  const {
    approval: { run },
  } = await api(approver.person).approvals.approve({
    always,
    approvalId,
    workspace: approver.workspace,
  });

  return run.state === "failed" ? run.error : null;
};

/** Revokes, as `approver`, every allowance the workspace has: the tools they allowed. */
export const revokeAllowances = async ({ person, workspace }: Approver) => {
  const client = api(person);
  const { allowances } = await client.allowances.list({ workspace });

  for (const { id } of allowances) {
    // oxlint-disable-next-line no-await-in-loop -- each step depends on the one before
    await client.allowances.revoke({ allowanceId: id, workspace });
  }

  return allowances.map(({ procedure }) => procedure);
};

export const callApproved = async (
  approver: Approver,
  agent: Agent,
  name: string,
  args: JsonObject = {},
) => {
  const approval = await callHeld(agent, name, args);
  const error = await approve(approver, approval);
  assert.equal(error, null, `${agent.label} ${name}, approved, failed: ${error}`);
  const answer = answeredOf.parse(await callOk(agent, "approvals_get", { approvalId: approval }));

  return answer.approval.run.result ?? null;
};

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
