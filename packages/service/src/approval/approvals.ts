import type { ApprovalStatus, ApproveInput } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, count, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import { call } from "@orpc/server";

import { apiKeyPrincipalById } from "../api-keys/api-key-auth";
import type { DbExecutor } from "../crm/db-executor";
import { notFound, refusalError } from "../crm/errors";
import { featureRouters, procedureAtPath } from "../feature-routers";
import { oauthPrincipalByConsent } from "../oauth/oauth-auth";
import type { CredentialPrincipal, ORPCContext } from "../orpc-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { allow } from "./approval-allowances";
import { ranOf, recordRun } from "./approval-requests";
import type { AskerGone, StoredApproval } from "./approval-state";
import {
  allowanceAgentOf,
  approvability,
  approvalStateAt,
  approvalView,
  approvedView,
  mayApprove,
  refusalOf,
  rejectability,
  rejectedView,
  requesterOf,
  requesterRefusal,
  SESSION_ENDED,
  STATUS_FILTERS,
  waitingFirst,
} from "./approval-state";
import { agentSessionPrincipal } from "../agent/session-principal";

const LIST_LIMIT = 100;

const approvalColumns = {
  agentSessionId: pendingApproval.agentSessionId,
  byAllowance: pendingApproval.byAllowance,
  createdAt: pendingApproval.createdAt,
  decidedAt: pendingApproval.decidedAt,
  decidedByName: user.name,
  error: pendingApproval.error,
  expiresAt: pendingApproval.expiresAt,
  id: pendingApproval.id,
  input: pendingApproval.input,
  inputHash: pendingApproval.inputHash,
  organizationId: pendingApproval.organizationId,
  outcome: pendingApproval.outcome,
  procedure: pendingApproval.procedure,
  requesterId: pendingApproval.requesterId,
  requesterKind: pendingApproval.requesterKind,
  requesterLabel: pendingApproval.requesterLabel,
  requesterScope: pendingApproval.requesterScope,
  result: pendingApproval.result,
  status: pendingApproval.status,
  summary: pendingApproval.summary,
  targets: pendingApproval.targets,
};

const selectApprovals = () =>
  db
    .select(approvalColumns)
    .from(pendingApproval)
    .leftJoin(user, eq(user.id, pendingApproval.decidedBy));

const inWorkspace = (organizationId: string, approvalId: string) =>
  and(eq(pendingApproval.organizationId, organizationId), eq(pendingApproval.id, approvalId));

const loadApproval = async (organizationId: string, approvalId: string) => {
  const [row] = await selectApprovals().where(inWorkspace(organizationId, approvalId)).limit(1);

  if (!row) {
    throw notFound("There's no such approval in this workspace.");
  }

  return row;
};

const requesterNow = async (row: StoredApproval) => {
  const requester = requesterOf(row);

  switch (requester.kind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(requester.keyId, row.organizationId);

      return (
        found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found
      ) satisfies { ok: true; principal: CredentialPrincipal } | { message: string; ok: false };
    }

    case "agent": {
      if (requester.agentSessionId === null) {
        return { message: SESSION_ENDED, ok: false } satisfies
          | { ok: true; principal: CredentialPrincipal }
          | { message: string; ok: false };
      }

      return agentSessionPrincipal(requester.agentSessionId, row.organizationId, requester.userId);
    }

    case "oauth": {
      const found = await oauthPrincipalByConsent(
        requester.consentId,
        row.organizationId,
        requester.scope,
      );

      return (
        found.ok ? { ok: true, principal: { grant: found.grant, kind: "oauth" } } : found
      ) satisfies { ok: true; principal: CredentialPrincipal } | { message: string; ok: false };
    }

    default: {
      throw requester satisfies never;
    }
  }
};

const whyGone = async (row: StoredApproval) => {
  const requester = await requesterNow(row);

  return requester.ok ? null : requester.message;
};

const askersGone = (reader: WorkspaceContext, rows: readonly StoredApproval[], now: Date) => {
  const reads = new Map<string, Promise<AskerGone>>();
  const approves = mayApprove(reader);

  return Promise.all(
    rows.map((row) => {
      if (!approves || approvalStateAt(row, now).status !== "pending") {
        return null;
      }

      const asker = `${row.requesterKind}:${row.requesterId}:${row.agentSessionId ?? ""}`;
      const read = reads.get(asker) ?? whyGone(row);
      reads.set(asker, read);

      return read;
    }),
  );
};

export const listApprovals = async (workspace: WorkspaceContext, status?: ApprovalStatus) => {
  const now = new Date();

  const rows = await selectApprovals()
    .where(
      and(
        eq(pendingApproval.organizationId, workspace.organizationId),
        status === undefined ? undefined : STATUS_FILTERS[status](now),
      ),
    )
    .orderBy(waitingFirst(now), desc(pendingApproval.createdAt), desc(pendingApproval.id))
    .limit(LIST_LIMIT);

  const gone = await askersGone(workspace, rows, now);

  return {
    approvals: await Promise.all(
      rows.map((row, at) => approvalView(workspace, row, now, gone[at] ?? null)),
    ),
  };
};

export const countPendingApprovals = async (workspace: WorkspaceContext) => {
  const [row] = await db
    .select({ count: count() })
    .from(pendingApproval)
    .where(
      and(
        eq(pendingApproval.organizationId, workspace.organizationId),
        STATUS_FILTERS.pending(new Date()),
      ),
    );

  return { count: row?.count ?? 0 };
};

export const getApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadApproval(workspace.organizationId, approvalId);
  const [gone = null] = await askersGone(workspace, [row], now);

  return { approval: await approvalView(workspace, row, now, gone) };
};

const loadPending = async (workspace: WorkspaceContext, approvalId: string, now: Date) => {
  const row = await loadApproval(workspace.organizationId, approvalId);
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
  decidedBy: string,
  now: Date,
) => {
  const claimed = await executor
    .update(pendingApproval)
    .set({ decidedAt: now, decidedBy, status })
    .where(and(inWorkspace(row.organizationId, row.id), STATUS_FILTERS.pending(now)))
    .returning({ id: pendingApproval.id });

  if (claimed.length > 0) {
    return;
  }

  const state = approvalStateAt(await loadApproval(row.organizationId, row.id), now);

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

  const agent = allowanceAgentOf(requesterOf(row));

  if (agent === null) {
    throw refusalError(requesterRefusal(row, SESSION_ENDED));
  }

  return agent;
};

/**
 * A failure is the change's answer, recorded on the approval, not the approval's. An allowance is
 * stored with the decision, so a lost race stores neither; it stays whatever the run comes to.
 */
export const approveApproval = async (
  workspace: WorkspaceContext,
  { always, approval: approvalId, workspace: workspaceSlug }: ApproveInput & { workspace: string },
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
  const { organizationId, userId } = workspace;
  await db.transaction(async (tx) => {
    await claimOrRefuse(tx, row, "approved", userId, now);

    if (agent !== null) {
      await allow(tx, { agent, by: userId, organizationId, procedure: row.procedure });
    }
  });

  const ran = await runApproved(
    row,
    procedure,
    approvable.input,
    requester.principal,
    workspaceSlug,
  );

  await recordRun(row, ran);
  const decided = { at: now, byName: workspace.actor.name };

  return { approval: await approvedView(workspace, row, decided, ran) };
};

export const rejectApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadPending(workspace, approvalId, now);
  const rejectable = rejectability(workspace);

  if (!rejectable.ok) {
    throw refusalError(rejectable);
  }

  await claimOrRefuse(db, row, "rejected", workspace.userId, now);

  return { approval: await rejectedView(row, { at: now, byName: workspace.actor.name }) };
};
