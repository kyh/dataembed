/**
 * The approvals namespace: the changes the approvals gate held (`approval-requests.ts`), listed for
 * people and agents, and decided by an owner or admin. Approving one runs it at once through the
 * router as the one that asked, with its access now and the input it stored (sealed, and checked
 * against its hash), so it is refused as that call would be. A pending approval past its
 * `expiresAt` is expired from then on, whatever is stored.
 *
 * What a change answered can carry a secret (a key `apiKeys.create` mints), so it is stored sealed
 * and shown only to the credential that asked; the approver sees whether it failed, and why.
 */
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

/** How many approvals a list returns: the newest. */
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

/** The state an approval is in at `now`: a pending one past its expiry is expired. */
const statusAt = (row: Pick<ApprovalRow, "expiresAt" | "status">, now: Date): ApprovalStatus =>
  row.status === "pending" && row.expiresAt <= now ? "expired" : row.status;

const toolAt = (procedure: string): AgentToolInfo | undefined =>
  agentCatalog().find((tool) => tool.path.join(".") === procedure);

/** The input an approval holds, opened; null when it can't be (tampered with, or a lost key). */
const storedInput = (row: Pick<ApprovalRow, "id" | "input" | "organizationId">) => {
  try {
    const text = openSecret(row.input, approvalInputAad(row.organizationId, row.id));
    return jsonObjectSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

/**
 * Whether `workspace` acts as the credential that asked: only it sees what the change answered.
 * For our agent that is the session, not its person: every session of theirs acts as them, and a
 * job reading web pages must not read a key minted in a thread.
 */
const askedBy = (
  { actor, agentSession }: WorkspaceContext,
  row: Pick<ApprovalRow, "agentSessionId" | "requesterId" | "requesterKind">,
) => {
  switch (row.requesterKind) {
    case "api_key": {
      return actor.type === "api_key" && actor.id === row.requesterId;
    }
    case "copilot": {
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

/** What the change answered, for the credential that asked; null for anyone else. */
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

/** Whether `workspace` is an owner or admin signed in: the people who decide approvals. */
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

/** The workspace's approvals in `status` (any by default), newest first. */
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

/** Why an approval no longer waits, as a CONFLICT to the one deciding it. */
const decided = (status: Exclude<ApprovalStatus, "pending">) => {
  const why = {
    approved: "This change was already approved.",
    expired: "This approval expired: ask the agent to make the change again.",
    rejected: "This change was rejected.",
  } satisfies Record<Exclude<ApprovalStatus, "pending">, string>;
  return conflict(why[status]);
};

/** Throws the CONFLICT of an approval that no longer waits. */
const assertPending = (row: ApprovalRow, now: Date) => {
  const status = statusAt(row, now);
  if (status !== "pending") {
    throw decided(status);
  }
};

/** Marks a waiting approval decided; false when it no longer waited (decided, or expired). */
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

/** The one that asked, as it may act now, or why it can't (a revoked key, an ended session…). */
const requesterNow = async (
  row: ApprovalRow,
): Promise<{ ok: true; principal: GatedPrincipal } | { message: string; ok: false }> => {
  switch (row.requesterKind) {
    case "api_key": {
      const found = await apiKeyPrincipalById(row.requesterId, row.organizationId);
      return found.ok ? { ok: true, principal: { key: found.key, kind: "api_key" } } : found;
    }
    case "copilot": {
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

/** The procedure an approval runs, as the router serves it. */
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

/** The CONFLICT of an approval someone else decided, or that expired, as it was claimed. */
const decidedMeanwhile = async (row: ApprovalRow) => {
  const status = statusAt(await loadApproval(row.organizationId, row.id), new Date());
  return decided(status === "pending" ? "expired" : status);
};

interface Ran {
  error: string | null;
  /** The sealed answer, for the credential that asked. */
  result: string | null;
}

/** Runs an approved change as `principal`: the gate lets exactly this call through. */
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

/**
 * Approves an approval and runs its change at once (see the module comment). Owners and admins,
 * who could make the change themselves; refused once it no longer waits, when what it stored
 * doesn't open or match its hash, or when the one that asked may no longer act. The approval
 * records whether the change failed: a failure is the change's answer, not the approval's.
 */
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

/** Rejects an approval: its change never runs. Owners and admins, while it waits. */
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
