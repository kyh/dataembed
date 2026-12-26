import { call } from "@orpc/server";
import type { ApprovalStatus, ApproveInput } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { and, count, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { approvals } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { agentSessionPrincipal } from "../agent/session-principal.ts";
import { allow } from "../allowance/allowances.ts";
import { apiKeyPrincipalById } from "../api-key/api-key-auth.ts";
import { connectedAppPrincipalById } from "../connected-app/connected-app-auth.ts";
import { notFound, refusalError } from "../errors.ts";
import { featureRouters, procedureAtPath } from "../feature-routers.ts";
import type { CredentialPrincipal, ORPCContext } from "../orpc-context.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { ranOf, saveRun } from "./approval-requests.ts";
import type { AskerGone, StoredApproval } from "./approval-state.ts";
import {
  allowanceAgentOf,
  approvability,
  approvalStateAt,
  mayApprove,
  refusalOf,
  rejectability,
  requesterOf,
  requesterRefusal,
  STATUS_FILTERS,
  toApproval,
  toRanApproval,
  toRejectedApproval,
  waitingFirst,
} from "./approval-state.ts";

const LIST_LIMIT = 100;

const approvalColumns = {
  affectedRecords: approvals.affectedRecords,
  agentSessionId: approvals.agentSessionId,
  apiKeyId: approvals.apiKeyId,
  connectedAppId: approvals.connectedAppId,
  createdAt: approvals.createdAt,
  decidedAt: approvals.decidedAt,
  decidedByName: users.name,
  error: approvals.error,
  expiresAt: approvals.expiresAt,
  id: approvals.id,
  input: approvals.input,
  inputHash: approvals.inputHash,
  outcome: approvals.outcome,
  procedure: approvals.procedure,
  requesterKind: approvals.requesterKind,
  requesterLabel: approvals.requesterLabel,
  requesterScope: approvals.requesterScope,
  result: approvals.result,
  status: approvals.status,
  summary: approvals.summary,
  userId: approvals.userId,
  workspaceId: approvals.workspaceId,
};

const selectApprovals = (executor: DbExecutor = db) =>
  executor
    .select(approvalColumns)
    .from(approvals)
    .leftJoin(users, eq(users.id, approvals.decidedByUserId));

const inWorkspace = (workspaceId: string, approvalId: string) =>
  and(eq(approvals.workspaceId, workspaceId), eq(approvals.id, approvalId));

const loadApproval = async (workspaceId: string, approvalId: string, executor: DbExecutor = db) => {
  const [row] = await selectApprovals(executor)
    .where(inWorkspace(workspaceId, approvalId))
    .limit(1);

  if (!row) {
    throw notFound("There's no such approval in this workspace.");
  }

  return row;
};

type RequesterNow = { ok: true; principal: CredentialPrincipal } | { message: string; ok: false };

const requesterNow = async (row: StoredApproval) => {
  const requester = requesterOf(row);

  switch (requester.kind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(requester.apiKeyId, row.workspaceId);

      return (
        found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found
      ) satisfies RequesterNow;
    }

    case "agent_session": {
      const found = await agentSessionPrincipal(
        requester.agentSessionId,
        row.workspaceId,
        requester.userId,
      );

      if (!found.ok) {
        return found satisfies RequesterNow;
      }

      return (
        found.principal.kind === "visitor_session"
          ? { message: "A visitor to the public demo changes nothing.", ok: false }
          : { ok: true, principal: found.principal }
      ) satisfies RequesterNow;
    }

    case "connected_app": {
      const found = await connectedAppPrincipalById(
        requester.connectedAppId,
        row.workspaceId,
        requester.scope,
      );

      return (
        found.ok ? { ok: true, principal: { grant: found.grant, kind: "connected_app" } } : found
      ) satisfies RequesterNow;
    }

    case "gone": {
      return { message: requester.reason, ok: false } satisfies RequesterNow;
    }

    default: {
      const exhaustive: never = requester;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const whyGone = async (row: StoredApproval) => {
  const requester = await requesterNow(row);

  return requester.ok ? null : requester.message;
};

const askersGone = async (reader: WorkspaceContext, rows: readonly StoredApproval[], now: Date) => {
  const reads = new Map<string, Promise<AskerGone>>();
  const approves = mayApprove(reader);

  return await Promise.all(
    rows.map(async (row) => {
      if (!approves || approvalStateAt(row, now).status !== "pending") {
        return null;
      }

      const asker = [
        row.requesterKind,
        row.agentSessionId,
        row.apiKeyId,
        row.connectedAppId,
        row.userId,
      ].join(":");

      const read = reads.get(asker) ?? whyGone(row);
      reads.set(asker, read);

      return await read;
    }),
  );
};

export const listApprovals = async (workspace: WorkspaceContext, status?: ApprovalStatus) => {
  const now = new Date();

  const rows = await selectApprovals()
    .where(
      and(
        eq(approvals.workspaceId, workspace.workspaceId),
        status === undefined ? undefined : STATUS_FILTERS[status](now),
      ),
    )
    .orderBy(waitingFirst(now), desc(approvals.createdAt), desc(approvals.id))
    .limit(LIST_LIMIT);

  const gone = await askersGone(workspace, rows, now);

  return {
    approvals: await Promise.all(
      rows.map(async (row, at) => await toApproval(workspace, row, now, gone[at] ?? null)),
    ),
  };
};

export const countPendingApprovals = async (workspace: WorkspaceContext) => {
  const [row] = await db
    .select({ count: count() })
    .from(approvals)
    .where(
      and(eq(approvals.workspaceId, workspace.workspaceId), STATUS_FILTERS.pending(new Date())),
    );

  return { count: row?.count ?? 0 };
};

export const getApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadApproval(workspace.workspaceId, approvalId);
  const [gone = null] = await askersGone(workspace, [row], now);

  return { approval: await toApproval(workspace, row, now, gone) };
};

const loadPending = async (workspace: WorkspaceContext, approvalId: string, now: Date) => {
  const row = await loadApproval(workspace.workspaceId, approvalId);
  const state = approvalStateAt(row, now);

  if (state.status !== "pending") {
    throw refusalError(refusalOf(state));
  }

  return row;
};

const claimOrRefuse = async (
  executor: DbExecutor,
  row: StoredApproval,
  status: "approved" | "rejected",
  decidedByUserId: string,
  now: Date,
) => {
  const claimed = await executor
    .update(approvals)
    .set({ decidedAt: now, decidedByUserId, status })
    .where(and(inWorkspace(row.workspaceId, row.id), STATUS_FILTERS.pending(now)))
    .returning({ id: approvals.id });

  if (claimed.length > 0) {
    return;
  }

  const state = approvalStateAt(await loadApproval(row.workspaceId, row.id, executor), now);

  if (state.status === "pending") {
    throw new Error(`Approval ${row.id} still waits, yet it couldn't be decided.`);
  }

  throw refusalError(refusalOf(state));
};

const runApproved = async (
  row: StoredApproval,
  procedure: ReturnType<typeof procedureAtPath>,
  own: JsonObject,
  principal: CredentialPrincipal,
  workspaceSlug: string,
) => {
  const context: ORPCContext = {
    approval: { id: row.id, inputHash: row.inputHash, procedure: row.procedure },
    headers: new Headers(),
    principal,
  };

  const [replay] = await Promise.allSettled([
    call(procedure, { ...own, workspace: workspaceSlug }, { context }),
  ]);

  return await ranOf(row, replay);
};

const allowanceAsked = (row: StoredApproval, always: boolean) => {
  if (!always) {
    return null;
  }

  const requester = requesterOf(row);

  if (requester.kind === "gone") {
    throw refusalError(requesterRefusal(row, requester.reason));
  }

  return allowanceAgentOf(requester);
};

/**
 * A failure is the change's answer, recorded on the approval, not the approval's. An allowance is
 * stored with the decision, so a lost race stores neither; it stays whatever the run comes to.
 */
export const approveApproval = async (
  workspace: WorkspaceContext,
  { always, approvalId, workspace: workspaceSlug }: ApproveInput & { workspace: string },
) => {
  const now = new Date();
  const row = await loadPending(workspace, approvalId, now);
  const approvable = await approvability(workspace, row);

  if (!approvable.ok) {
    throw refusalError(approvable);
  }

  const agent = allowanceAsked(row, always);
  const requester = await requesterNow(row);

  if (!requester.ok) {
    throw refusalError(requesterRefusal(row, requester.message));
  }

  const procedure = procedureAtPath(featureRouters, approvable.tool.path);
  const { workspaceId, userId } = workspace;
  await db.transaction(async (tx) => {
    await claimOrRefuse(tx, row, "approved", userId, now);

    if (agent !== null) {
      await allow(tx, { agent, by: userId, procedure: row.procedure, workspaceId });
    }
  });

  const ran = await runApproved(
    row,
    procedure,
    approvable.input,
    requester.principal,
    workspaceSlug,
  );

  await saveRun(row, ran);
  const decided = { at: now, byName: workspace.actor.name };

  return { approval: await toRanApproval(workspace, row, decided, ran) };
};

export const rejectApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadPending(workspace, approvalId, now);
  const rejectable = rejectability(workspace);

  if (!rejectable.ok) {
    throw refusalError(rejectable);
  }

  await claimOrRefuse(db, row, "rejected", workspace.userId, now);

  return { approval: await toRejectedApproval(row, { at: now, byName: workspace.actor.name }) };
};
