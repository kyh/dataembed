// Approving runs the change at once as the one that asked, with its access now, so it's refused as
// that call would be. Its answer can carry a secret (a minted key), so it's sealed and shown only
// to the credential that asked.
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentCatalog, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { Approval, ApprovalStatus } from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isText, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq, gt, lte, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import { call, getRouter, ORPCError, Procedure } from "@orpc/server";

import { apiKeyPrincipalById } from "../api-keys/api-key-auth";
import { conflict, forbidden, notFound } from "../crm/errors";
import { openSecret, sealSecret } from "../crypto/secret-box";
import { featureRouters } from "../feature-routers";
import { oauthPrincipalByConsent } from "../oauth/oauth-auth";
import type { ORPCContext } from "../orpc-context";
import { accessRefusal } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId, assertAdmin, hasScope } from "../workspace/workspace-context";
import type { GatedPrincipal } from "./approval-requests";
import { approvalInputAad, approvalResultAad, hashApprovalInput } from "./approval-requests";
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

type ApprovalRow = Awaited<ReturnType<typeof selectApprovals>>[number];

const statusAt = (row: Pick<ApprovalRow, "expiresAt" | "status">, now: Date): ApprovalStatus =>
  row.status === "pending" && row.expiresAt <= now ? "expired" : row.status;

const toolAt = (procedure: string): AgentToolInfo | undefined =>
  agentCatalog().find((tool) => tool.path.join(".") === procedure);

const storedInput = (row: Pick<ApprovalRow, "id" | "input" | "organizationId">) => {
  try {
    const text = openSecret(row.input, approvalInputAad(row.organizationId, row.id));
    return jsonObjectSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

// For our agent, the session rather than its person: a job reading web pages must not read a key
// minted in a thread.
const askedBy = (
  { actor, agentSession }: WorkspaceContext,
  row: Pick<ApprovalRow, "agentSessionId" | "requesterId" | "requesterKind">,
) => {
  switch (row.requesterKind) {
    case "api_key": {
      return actor.type === "api_key" && actor.id === row.requesterId;
    }
    case "agent": {
      return (
        actor.type === "agent" &&
        actor.id === row.requesterId &&
        row.agentSessionId !== null &&
        agentSession?.id === row.agentSessionId
      );
    }
    case "oauth": {
      return actor.type === "oauth" && actor.id === row.requesterId;
    }
    default: {
      throw row.requesterKind satisfies never;
    }
  }
};

const resultFor = (workspace: WorkspaceContext, row: ApprovalRow): JsonValue => {
  if (!isText(row.result) || !askedBy(workspace, row)) {
    return null;
  }
  try {
    const answered: JsonValue = JSON.parse(
      openSecret(row.result, approvalResultAad(row.organizationId, row.id)),
    );
    return answered;
  } catch {
    return null;
  }
};

const decides = (workspace: WorkspaceContext) =>
  workspace.actor.type === "user" && hasScope(workspace, "admin");

const toApproval = (workspace: WorkspaceContext, row: ApprovalRow, now: Date): Approval => {
  const status = statusAt(row, now);
  const tool = toolAt(row.procedure);
  const input = storedInput(row);
  const pending = status === "pending" && decides(workspace);
  return {
    agentSessionId: row.agentSessionId,
    canApprove: pending && tool !== undefined && accessRefusal(workspace, tool.access) === null,
    canReject: pending,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decidedByName: row.decidedByName,
    error: row.error,
    expiresAt: row.expiresAt.toISOString(),
    id: row.id,
    input: tool && input ? (maskWriteOnly(tool, input) ?? null) : null,
    procedure: row.procedure,
    requester: { kind: row.requesterKind, label: row.requesterLabel },
    result: resultFor(workspace, row),
    status,
    summary: row.summary,
  };
};

const inWorkspace = (organizationId: string, approvalId: string) =>
  and(eq(pendingApproval.organizationId, organizationId), eq(pendingApproval.id, approvalId));

const loadApproval = async (organizationId: string, approvalId: string) => {
  const [row] = await selectApprovals().where(inWorkspace(organizationId, approvalId)).limit(1);
  if (!row) {
    throw notFound("There's no such approval in this workspace.");
  }
  return row;
};

const STATUS_FILTERS = {
  approved: () => eq(pendingApproval.status, "approved"),
  expired: (now: Date) =>
    or(
      eq(pendingApproval.status, "expired"),
      and(eq(pendingApproval.status, "pending"), lte(pendingApproval.expiresAt, now)),
    ),
  pending: (now: Date) =>
    and(eq(pendingApproval.status, "pending"), gt(pendingApproval.expiresAt, now)),
  rejected: () => eq(pendingApproval.status, "rejected"),
} satisfies Record<ApprovalStatus, (now: Date) => SQL | undefined>;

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
  return { approvals: rows.map((row) => toApproval(workspace, row, now)) };
};

export const getApproval = async (workspace: WorkspaceContext, approvalId: string) => ({
  approval: toApproval(
    workspace,
    await loadApproval(workspace.organizationId, approvalId),
    new Date(),
  ),
});

const decided = (status: Exclude<ApprovalStatus, "pending">) => {
  const why = {
    approved: "This change was already approved.",
    expired: "This approval expired: ask the agent to make the change again.",
    rejected: "This change was rejected.",
  } satisfies Record<Exclude<ApprovalStatus, "pending">, string>;
  return conflict(why[status]);
};

const assertPending = (row: ApprovalRow, now: Date) => {
  const status = statusAt(row, now);
  if (status !== "pending") {
    throw decided(status);
  }
};

const claim = async (
  row: ApprovalRow,
  status: "approved" | "rejected",
  decidedBy: string,
  now: Date,
) => {
  const claimed = await db
    .update(pendingApproval)
    .set({ decidedAt: now, decidedBy, status })
    .where(
      and(
        inWorkspace(row.organizationId, row.id),
        eq(pendingApproval.status, "pending"),
        gt(pendingApproval.expiresAt, now),
      ),
    )
    .returning({ id: pendingApproval.id });
  return claimed.length > 0;
};

const requesterNow = async (
  row: ApprovalRow,
): Promise<{ ok: true; principal: GatedPrincipal } | { message: string; ok: false }> => {
  switch (row.requesterKind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(row.requesterId, row.organizationId);
      return found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found;
    }
    case "agent": {
      if (row.agentSessionId === null) {
        return { message: "This agent session has ended.", ok: false };
      }
      const found = await agentSessionPrincipal(row.agentSessionId, row.organizationId);
      if (found.ok && found.principal.userId !== row.requesterId) {
        return { message: "This agent session has ended.", ok: false };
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

const decidedMeanwhile = async (row: ApprovalRow) => {
  const status = statusAt(await loadApproval(row.organizationId, row.id), new Date());
  return decided(status === "pending" ? "expired" : status);
};

interface Ran {
  error: string | null;
  result: string | null;
}

const runApproved = async (
  row: ApprovalRow,
  tool: AgentToolInfo,
  own: JsonObject,
  principal: GatedPrincipal,
  workspaceSlug: string,
): Promise<Ran> => {
  const context: ORPCContext = {
    approval: { id: row.id, inputHash: row.inputHash, procedure: row.procedure },
    headers: new Headers(),
    principal,
  };
  try {
    const answered = await call(
      procedureOf(tool),
      { ...own, workspace: workspaceSlug },
      { context },
    );
    const sealed = sealSecret(
      JSON.stringify(answered) ?? "null",
      approvalResultAad(row.organizationId, row.id),
    );
    return { error: null, result: sealed };
  } catch (error) {
    if (error instanceof ORPCError) {
      return { error: error.message, result: null };
    }
    console.error("[approvals] an approved change failed", error);
    return { error: "It failed unexpectedly.", result: null };
  }
};

/** A failure is the change's answer, recorded on the approval, not the approval's. */
export const approveApproval = async (
  workspace: WorkspaceContext,
  approvalId: string,
  workspaceSlug: string,
) => {
  assertAdmin(workspace, "approve changes agents ask for");
  const now = new Date();
  const row = await loadApproval(workspace.organizationId, approvalId);
  assertPending(row, now);
  const tool = toolAt(row.procedure);
  if (!tool) {
    throw conflict("Agents can no longer make this change, so it can't run.");
  }
  const refusal = accessRefusal(workspace, tool.access);
  if (refusal !== null) {
    throw forbidden(`You can't approve this change. ${refusal}`);
  }
  const own = storedInput(row);
  if (own === null || hashApprovalInput(own) !== row.inputHash) {
    throw conflict(
      "This approval's change can't be read back as it was asked for, so it can't run.",
    );
  }
  const requester = await requesterNow(row);
  if (!requester.ok) {
    throw conflict(`${row.requesterLabel} can no longer make this change: ${requester.message}`);
  }
  const decidedBy = actingPersonId(workspace);
  if (!(await claim(row, "approved", decidedBy, now))) {
    throw await decidedMeanwhile(row);
  }
  const ran = await runApproved(row, tool, own, requester.principal, workspaceSlug);
  await db.update(pendingApproval).set(ran).where(inWorkspace(row.organizationId, row.id));
  // Built from what ran, not read back: deleting the workspace takes this approval with it.
  const updated: ApprovalRow = {
    ...row,
    decidedAt: now,
    decidedByName: await personName(decidedBy),
    error: ran.error,
    result: ran.result,
    status: "approved",
  };
  return { approval: toApproval(workspace, updated, now) };
};

export const rejectApproval = async (workspace: WorkspaceContext, approvalId: string) => {
  assertAdmin(workspace, "reject changes agents ask for");
  const now = new Date();
  const row = await loadApproval(workspace.organizationId, approvalId);
  assertPending(row, now);
  const decidedBy = actingPersonId(workspace);
  if (!(await claim(row, "rejected", decidedBy, now))) {
    assertPending(await loadApproval(workspace.organizationId, approvalId), new Date());
    throw decided("rejected");
  }
  return {
    approval: toApproval(
      workspace,
      { ...row, decidedAt: now, decidedByName: await personName(decidedBy), status: "rejected" },
      now,
    ),
  };
};
