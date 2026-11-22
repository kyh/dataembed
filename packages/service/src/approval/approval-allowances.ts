import type { AllowanceAgent } from "@repo/contract/approval/approval-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { allowances } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import type { DbExecutor } from "../crm/db-executor";
import { notFound } from "../crm/errors";
import { assertAdmin } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";

const agentColumns = (agent: AllowanceAgent) => {
  switch (agent.kind) {
    case "agent": {
      return { agentSessionId: agent.agentSessionId, apiKeyId: null, connectedAppId: null };
    }

    case "api_key": {
      return { agentSessionId: null, apiKeyId: agent.keyId, connectedAppId: null };
    }

    case "oauth": {
      return { agentSessionId: null, apiKeyId: null, connectedAppId: agent.appId };
    }

    default: {
      throw agent satisfies never;
    }
  }
};

const isAgent = (agent: AllowanceAgent) => {
  switch (agent.kind) {
    case "agent": {
      return eq(allowances.agentSessionId, agent.agentSessionId);
    }

    case "api_key": {
      return eq(allowances.apiKeyId, agent.keyId);
    }

    case "oauth": {
      return eq(allowances.connectedAppId, agent.appId);
    }

    default: {
      throw agent satisfies never;
    }
  }
};

type AllowanceRow = Pick<
  typeof allowances.$inferSelect,
  "agentSessionId" | "apiKeyId" | "connectedAppId" | "createdAt" | "id" | "procedure"
> & { createdByName: string | null };

const agentOf = (row: AllowanceRow) => {
  if (row.agentSessionId !== null) {
    return { agentSessionId: row.agentSessionId, kind: "agent" } satisfies AllowanceAgent;
  }

  if (row.apiKeyId !== null) {
    return { keyId: row.apiKeyId, kind: "api_key" } satisfies AllowanceAgent;
  }

  if (row.connectedAppId !== null) {
    return { appId: row.connectedAppId, kind: "oauth" } satisfies AllowanceAgent;
  }

  throw new Error(`Allowance ${row.id} names no agent.`);
};

const allowanceView = (row: AllowanceRow) => ({
  agent: agentOf(row),
  createdAt: row.createdAt.toISOString(),
  createdByName: row.createdByName,
  id: row.id,
  procedure: row.procedure,
});

const selectAllowances = () =>
  db
    .select({
      agentSessionId: allowances.agentSessionId,
      apiKeyId: allowances.apiKeyId,
      connectedAppId: allowances.connectedAppId,
      createdAt: allowances.createdAt,
      createdByName: users.name,
      id: allowances.id,
      procedure: allowances.procedure,
    })
    .from(allowances)
    .leftJoin(users, eq(users.id, allowances.createdBy));

/** Who allowed `agent` `procedure` here, or undefined while nobody has. */
export const allowanceFor = async (
  workspaceId: string,
  agent: AllowanceAgent,
  procedure: string,
) => {
  const [found] = await db
    .select({ createdBy: allowances.createdBy })
    .from(allowances)
    .where(
      and(
        eq(allowances.workspaceId, workspaceId),
        eq(allowances.procedure, procedure),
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
    workspaceId,
    procedure,
  }: {
    agent: AllowanceAgent;
    by: string;
    workspaceId: string;
    procedure: string;
  },
) => {
  await executor
    .insert(allowances)
    .values({ ...agentColumns(agent), createdBy: by, procedure, workspaceId })
    .onConflictDoNothing();
};

export const listAllowances = async (workspace: WorkspaceContext) => {
  const rows = await selectAllowances()
    .where(eq(allowances.workspaceId, workspace.workspaceId))
    .orderBy(desc(allowances.createdAt), desc(allowances.id));

  return { allowances: rows.map(allowanceView) };
};

/** Read, then deleted: one revoked meanwhile is NOT_FOUND, as if it never was. */
export const revokeAllowance = async (workspace: WorkspaceContext, allowanceId: string) => {
  assertAdmin(workspace, "revoke what agents are always allowed");

  const inWorkspace = and(
    eq(allowances.workspaceId, workspace.workspaceId),
    eq(allowances.id, allowanceId),
  );

  const [row] = await selectAllowances().where(inWorkspace).limit(1);

  const deleted = row
    ? await db.delete(allowances).where(inWorkspace).returning({ id: allowances.id })
    : [];

  if (!row || deleted.length === 0) {
    throw notFound("There's no such allowance in this workspace.");
  }

  return { allowance: allowanceView(row) };
};
