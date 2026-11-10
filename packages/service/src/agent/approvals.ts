// Approving runs the change at once as the one that asked, with its access now, so it's refused as
// that call would be. Its answer can carry a secret (a minted key), so it's sealed and shown only
// to the credential that asked. What a row reads as is `approval-state.ts`'s; this file decides.
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import type { ApprovalStatus } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { and, desc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import { call, getRouter, ORPCError, Procedure } from "@orpc/server";

import { apiKeyPrincipalById } from "../api-keys/api-key-auth";
import { conflict, forbidden, notFound } from "../crm/errors";
import { sealSecret } from "../crypto/secret-box";
import { featureRouters } from "../feature-routers";
import { oauthPrincipalByConsent } from "../oauth/oauth-auth";
import type { ORPCContext } from "../orpc-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import type { GatedPrincipal } from "./approval-requests";
import { approvalResultAad } from "./approval-requests";
import type { Ran, Refusal, StoredApproval } from "./approval-state";
import {
  approvability,
  approvalStateAt,
  approvalView,
  approvedView,
  refusalOf,
  rejectability,
  rejectedView,
  requesterRefusal,
  SESSION_ENDED,
  STATUS_FILTERS,
} from "./approval-state";
import { agentSessionPrincipal } from "./session-principal";

const LIST_LIMIT = 100;

const approvalColumns = {
  agentSessionId: pendingApproval.agentSessionId,
  createdAt: pendingApproval.createdAt,
  decidedAt: pendingApproval.decidedAt,
  decidedByName: user.name,
  error: pendingApproval.error,
  expiresAt: pendingApproval.expiresAt,
  id: pendingApproval.id,
  input: pendingApproval.input,
  inputHash: pendingApproval.inputHash,
  organizationId: pendingApproval.organizationId,
  procedure: pendingApproval.procedure,
  requesterId: pendingApproval.requesterId,
  requesterKind: pendingApproval.requesterKind,
  requesterLabel: pendingApproval.requesterLabel,
  result: pendingApproval.result,
  status: pendingApproval.status,
  summary: pendingApproval.summary,
};

const selectApprovals = () =>
  db
    .select(approvalColumns)
    .from(pendingApproval)
    .leftJoin(user, eq(user.id, pendingApproval.decidedBy));

const refusalError = ({ code, reason }: Refusal) =>
  code === "CONFLICT" ? conflict(reason) : forbidden(reason);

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

export const listApprovals = async (workspace: WorkspaceContext, status?: ApprovalStatus) => {
  const now = new Date();
  const rows = await selectApprovals()
    .where(
      and(
        eq(pendingApproval.organizationId, workspace.organizationId),
        status === undefined ? undefined : STATUS_FILTERS[status](now),
      ),
    )
    .orderBy(desc(pendingApproval.createdAt), desc(pendingApproval.id))
    .limit(LIST_LIMIT);
  return { approvals: rows.map((row) => approvalView(workspace, row, now)) };
};

export const getApproval = async (workspace: WorkspaceContext, approvalId: string) => ({
  approval: approvalView(
    workspace,
    await loadApproval(workspace.organizationId, approvalId),
    new Date(),
  ),
});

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
  row: StoredApproval,
  status: "approved" | "rejected",
  decidedBy: string,
  now: Date,
) => {
  const claimed = await db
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

const requesterNow = async (
  row: StoredApproval,
): Promise<{ ok: true; principal: GatedPrincipal } | { message: string; ok: false }> => {
  switch (row.requesterKind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(row.requesterId, row.organizationId);
      return found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found;
    }
    case "agent": {
      if (row.agentSessionId === null) {
        return { message: SESSION_ENDED, ok: false };
      }
      const found = await agentSessionPrincipal(row.agentSessionId, row.organizationId);
      if (found.ok && found.principal.userId !== row.requesterId) {
        return { message: SESSION_ENDED, ok: false };
      }
      return found;
    }
    case "oauth": {
      const found = await oauthPrincipalByConsent(row.requesterId, row.organizationId);
      return found.ok ? { ok: true, principal: { grant: found.grant, kind: "oauth" } } : found;
    }
    default: {
      throw row.requesterKind satisfies never;
    }
  }
};

const procedureOf = (tool: AgentToolInfo) => {
  const procedure = getRouter(featureRouters, tool.path);
  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${tool.path.join(".")}.`);
  }
  return procedure;
};

const personName = async (userId: string) => {
  const found = await db.query.user.findFirst({ columns: { name: true }, where: { id: userId } });
  return found?.name ?? null;
};

const runApproved = async (
  row: StoredApproval,
  procedure: ReturnType<typeof procedureOf>,
  own: JsonObject,
  principal: GatedPrincipal,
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
  if (replay.status === "rejected") {
    if (replay.reason instanceof ORPCError) {
      return { error: replay.reason.message, state: "failed" };
    }
    console.error("[approvals] an approved change failed", replay.reason);
    return { error: "It failed unexpectedly.", state: "failed" };
  }
  // Apart from the call: the change ran, so a fault sealing its answer mustn't record it as failed.
  const sealed = sealSecret(
    JSON.stringify(replay.value) ?? "null",
    approvalResultAad(row.organizationId, row.id),
  );
  return { sealed, state: "succeeded" };
};

/** A failure is the change's answer, recorded on the approval, not the approval's. */
export const approveApproval = async (
  workspace: WorkspaceContext,
  approvalId: string,
  workspaceSlug: string,
) => {
  const now = new Date();
  const row = await loadPending(workspace, approvalId, now);
  const approvable = approvability(workspace, row);
  if (!approvable.ok) {
    throw refusalError(approvable);
  }
  const requester = await requesterNow(row);
  if (!requester.ok) {
    throw refusalError(requesterRefusal(row, requester.message));
  }
  const procedure = procedureOf(approvable.tool);
  const decidedBy = actingPersonId(workspace);
  await claimOrRefuse(row, "approved", decidedBy, now);
  const ran = await runApproved(
    row,
    procedure,
    approvable.input,
    requester.principal,
    workspaceSlug,
  );
  await db
    .update(pendingApproval)
    .set(
      ran.state === "succeeded"
        ? { error: null, result: ran.sealed }
        : { error: ran.error, result: null },
    )
    .where(inWorkspace(row.organizationId, row.id));
  const decided = { at: now, byName: await personName(decidedBy) };
  return { approval: approvedView(workspace, row, decided, ran) };
};

export const rejectApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  const now = new Date();
  const row = await loadPending(workspace, approvalId, now);
  const rejectable = rejectability(workspace);
  if (!rejectable.ok) {
    throw refusalError(rejectable);
  }
  const decidedBy = actingPersonId(workspace);
  await claimOrRefuse(row, "rejected", decidedBy, now);
  return { approval: rejectedView(row, { at: now, byName: await personName(decidedBy) }) };
};
