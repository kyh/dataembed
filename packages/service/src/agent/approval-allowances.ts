// Allowances: tools an admin always allows one agent. The gate (`approval-requests.ts`) reads them;
// `approvals.approve` with `always` writes one. Each goes with its agent through its foreign keys:
// a thread or job's session, an API key, a connected app's grant.
import type { Allowance, AllowanceAgent } from "@repo/contract/approval/approval-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { approvalAllowance } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "../crm/db-executor";
import { notFound } from "../crm/errors";
import { assertAdmin } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";

/** The one column naming the agent; the others stay null (`approval_allowance_agent_check`). */
const agentColumns = (agent: AllowanceAgent) => {
  switch (agent.kind) {
    case "agent": {
      return { agentSessionId: agent.agentSessionId, apiKeyId: null, oauthConsentId: null };
    }
    case "api_key": {
      return { agentSessionId: null, apiKeyId: agent.keyId, oauthConsentId: null };
    }
    case "oauth": {
      return { agentSessionId: null, apiKeyId: null, oauthConsentId: agent.appId };
    }
    default: {
      throw agent satisfies never;
    }
  }
};

const isAgent = (agent: AllowanceAgent): SQL => {
  switch (agent.kind) {
    case "agent": {
      return eq(approvalAllowance.agentSessionId, agent.agentSessionId);
    }
    case "api_key": {
      return eq(approvalAllowance.apiKeyId, agent.keyId);
    }
    case "oauth": {
      return eq(approvalAllowance.oauthConsentId, agent.appId);
    }
    default: {
      throw agent satisfies never;
    }
  }
};

type AllowanceRow = Pick<
  typeof approvalAllowance.$inferSelect,
  "agentSessionId" | "apiKeyId" | "createdAt" | "id" | "oauthConsentId" | "procedure"
> & { createdByName: string | null };

// The CHECK guarantees exactly one; a row breaking it is a bug, not an agent.
const agentOf = (row: AllowanceRow): AllowanceAgent => {
  if (row.agentSessionId !== null) {
    return { agentSessionId: row.agentSessionId, kind: "agent" };
  }
  if (row.apiKeyId !== null) {
    return { keyId: row.apiKeyId, kind: "api_key" };
  }
  if (row.oauthConsentId !== null) {
    return { appId: row.oauthConsentId, kind: "oauth" };
  }
  throw new Error(`Allowance ${row.id} names no agent.`);
};

const allowanceView = (row: AllowanceRow): Allowance => ({
  agent: agentOf(row),
  createdAt: row.createdAt.toISOString(),
  createdByName: row.createdByName,
  id: row.id,
  procedure: row.procedure,
});

const selectAllowances = () =>
  db
    .select({
      agentSessionId: approvalAllowance.agentSessionId,
      apiKeyId: approvalAllowance.apiKeyId,
      createdAt: approvalAllowance.createdAt,
      createdByName: user.name,
      id: approvalAllowance.id,
      oauthConsentId: approvalAllowance.oauthConsentId,
      procedure: approvalAllowance.procedure,
    })
    .from(approvalAllowance)
    .leftJoin(user, eq(user.id, approvalAllowance.createdBy));

/** Who allowed `agent` `procedure` here, or undefined while nobody has. */
export const allowanceFor = async (
  organizationId: string,
  agent: AllowanceAgent,
  procedure: string,
) => {
  const [found] = await db
    .select({ createdBy: approvalAllowance.createdBy })
    .from(approvalAllowance)
    .where(
      and(
        eq(approvalAllowance.organizationId, organizationId),
        eq(approvalAllowance.procedure, procedure),
        isAgent(agent),
      ),
    )
    .limit(1);
  return found;
};

/** Allowing it again changes nothing: the first who allowed it stays. */
export const allow = async (
  executor: DbExecutor,
  {
    agent,
    by,
    organizationId,
    procedure,
  }: {
    agent: AllowanceAgent;
    by: string;
    organizationId: string;
    procedure: string;
  },
) => {
  await executor
    .insert(approvalAllowance)
    .values({ ...agentColumns(agent), createdBy: by, organizationId, procedure })
    .onConflictDoNothing();
};

export const listAllowances = async (workspace: WorkspaceContext) => {
  const rows = await selectAllowances()
    .where(eq(approvalAllowance.organizationId, workspace.organizationId))
    .orderBy(desc(approvalAllowance.createdAt), desc(approvalAllowance.id));
  return { allowances: rows.map(allowanceView) };
};

/** Read, then deleted: one revoked meanwhile is NOT_FOUND, as if it never was. */
export const revokeAllowance = async (workspace: WorkspaceContext, allowanceId: string) => {
  assertAdmin(workspace, "revoke what agents are always allowed");
  const inWorkspace = and(
    eq(approvalAllowance.organizationId, workspace.organizationId),
    eq(approvalAllowance.id, allowanceId),
  );
  const [row] = await selectAllowances().where(inWorkspace).limit(1);
  const deleted = row
    ? await db.delete(approvalAllowance).where(inWorkspace).returning({ id: approvalAllowance.id })
    : [];
  if (!row || deleted.length === 0) {
    throw notFound("There's no such allowance in this workspace.");
  }
  return { allowance: allowanceView(row) };
};
