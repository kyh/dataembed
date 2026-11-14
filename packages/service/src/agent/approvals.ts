// Approving runs the change at once as the one that asked, with its access now, so it's refused as
// that call would be. Its answer can carry a secret (a minted key), so it's sealed and shown only
// to the credential that asked. What a row reads as is `approval-state.ts`'s; this file decides.
// Approving with `always` also allows the asker the tool from then on (`approval-allowances.ts`).
import type { ApprovalStatus, ApproveInput } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, desc, eq } from "@repo/db";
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
import type { Ran } from "./approval-requests";
import { ranOf, recordRun } from "./approval-requests";
import type { AskerGone, StoredApproval } from "./approval-state";
import {
  allowanceAgentOf,
  approvability,
  approvalStateAt,
  approvalView,
  approvedView,
  refusalOf,
  rejectability,
  rejectedView,
  requesterOf,
  requesterRefusal,
  SESSION_ENDED,
  STATUS_FILTERS,
  waitingFirst,
} from "./approval-state";
import { agentSessionPrincipal } from "./session-principal";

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

const loadApproval = async (
  organizationId: string,
  approvalId: string,
): Promise<StoredApproval> => {
  const [row] = await selectApprovals().where(inWorkspace(organizationId, approvalId)).limit(1);
  if (!row) {
    throw notFound("There's no such approval in this workspace.");
  }
  return row;
};

const requesterNow = async (
  row: StoredApproval,
): Promise<{ ok: true; principal: CredentialPrincipal } | { message: string; ok: false }> => {
  const requester = requesterOf(row);
  switch (requester.kind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(requester.keyId, row.organizationId);
      return found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found;
    }
    case "agent": {
      if (requester.agentSessionId === null) {
        return { message: SESSION_ENDED, ok: false };
      }
      return agentSessionPrincipal(requester.agentSessionId, row.organizationId, requester.userId);
    }
    case "oauth": {
      const found = await oauthPrincipalByConsent(
        requester.consentId,
        row.organizationId,
        requester.scope,
      );
      return found.ok ? { ok: true, principal: { grant: found.grant, kind: "oauth" } } : found;
    }
    default: {
      throw requester satisfies never;
    }
  }
};

const whyGone = async (row: StoredApproval): Promise<AskerGone> => {
  const requester = await requesterNow(row);
  return requester.ok ? null : requester.message;
};

/** For each pending approval, why its asker can no longer act: read once per asker. */
const askersGone = (rows: readonly StoredApproval[], now: Date) => {
  const reads = new Map<string, Promise<AskerGone>>();
  return Promise.all(
    rows.map((row): Promise<AskerGone> | null => {
      if (approvalStateAt(row, now).status !== "pending") {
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
  const gone = await askersGone(rows, now);
  return {
    approvals: await Promise.all(
      rows.map((row, at) => approvalView(workspace, row, now, gone[at] ?? null)),
    ),
  };
};

export const getApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadApproval(workspace.organizationId, approvalId);
  const [gone = null] = await askersGone([row], now);
  return { approval: await approvalView(workspace, row, now, gone) };
};

/** Refuses one no longer waiting, in the words its state gives. */
const loadPending = async (workspace: WorkspaceContext, approvalId: string, now: Date) => {
  const row = await loadApproval(workspace.organizationId, approvalId);
  const state = approvalStateAt(row, now);
  if (state.status !== "pending") {
    throw refusalError(refusalOf(state));
  }
  return row;
};

/**
 * The one way a decision is stored, and the one lost-race path: read back at the same `now`, the
 * row can't still be pending, so the refusal names what won.
 */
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
): Promise<Ran> => {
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

/** Null without `always`; refused once our agent's session is gone, as approve would be. */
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
