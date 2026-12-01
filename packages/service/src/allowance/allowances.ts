import type { AllowanceAgent } from "@repo/contract/allowance/allowance-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { allowances } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { notFound } from "../errors.ts";
import { assertAdmin } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

const agentColumns = (agent: AllowanceAgent) => {
  switch (agent.kind) {
    case "agent_session": {
      return { agentSessionId: agent.agentSessionId, apiKeyId: null, connectedAppId: null };
    }

    case "api_key": {
      return { agentSessionId: null, apiKeyId: agent.apiKeyId, connectedAppId: null };
    }

    case "connected_app": {
      return { agentSessionId: null, apiKeyId: null, connectedAppId: agent.connectedAppId };
    }

    default: {
      const exhaustive: never = agent;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const isAgent = (agent: AllowanceAgent) => {
  switch (agent.kind) {
    case "agent_session": {
      return eq(allowances.agentSessionId, agent.agentSessionId);
    }

    case "api_key": {
      return eq(allowances.apiKeyId, agent.apiKeyId);
    }

    case "connected_app": {
      return eq(allowances.connectedAppId, agent.connectedAppId);
    }

    default: {
      const exhaustive: never = agent;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

type AllowanceRow = Pick<
  typeof allowances.$inferSelect,
  "agentSessionId" | "apiKeyId" | "connectedAppId" | "createdAt" | "id" | "procedure"
> & { createdByName: string | null };

const agentOf = (row: AllowanceRow) => {
  if (row.agentSessionId !== null) {
    return { agentSessionId: row.agentSessionId, kind: "agent_session" } satisfies AllowanceAgent;
  }

  if (row.apiKeyId !== null) {
    return { apiKeyId: row.apiKeyId, kind: "api_key" } satisfies AllowanceAgent;
  }

  if (row.connectedAppId !== null) {
    return { connectedAppId: row.connectedAppId, kind: "connected_app" } satisfies AllowanceAgent;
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
    .leftJoin(users, eq(users.id, allowances.createdByUserId));

/** Who allowed `agent` `procedure` here, or undefined while nobody has. */
export const allowanceFor = async (
  workspaceId: string,
  agent: AllowanceAgent,
  procedure: string,
) => {
  const [found] = await db
    .select({ createdByUserId: allowances.createdByUserId })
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
    .values({ ...agentColumns(agent), createdByUserId: by, procedure, workspaceId })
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
