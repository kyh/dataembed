import type { Access, Scope } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentToolAt, maskWriteOnly } from "@repo/contract/agent-catalog";
import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import type {
  AllowanceAgent,
  Approval,
  ApprovalRun,
  ApprovalStatus,
  RanApproval,
  RejectedApproval,
  StoredApprovalStatus,
} from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isText, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq, gt, lt, lte, not, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";

import type { Refusal } from "../crm/errors";
import { openSecret } from "../crypto/secret-box";
import { accessRefusal, adminRefusal, procedureAccess } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { Ran } from "./approval-requests";
import {
  approvalInputAad,
  approvalResultAad,
  approvalTargetsAad,
  hashApprovalInput,
} from "./approval-requests";

/**
 * Longer than the 90 s `maxDuration` of `/api/orpc` and `/api/v1`, the routes that serve
 * `approvals.approve`: no outcome by then means none is coming. Raise it with them.
 */
export const RUN_DEADLINE_MS = 5 * 60_000;

type ApprovalRow = typeof pendingApproval.$inferSelect;

export type StoredApproval = Pick<
  ApprovalRow,
  | "agentSessionId"
  | "byAllowance"
  | "createdAt"
  | "decidedAt"
  | "error"
  | "expiresAt"
  | "id"
  | "input"
  | "inputHash"
  | "organizationId"
  | "outcome"
  | "procedure"
  | "requesterId"
  | "requesterKind"
  | "requesterLabel"
  | "requesterScope"
  | "result"
  | "status"
  | "summary"
  | "targets"
> & { decidedByName: string | null };

/** Who asked, by kind: only an app's replay needs the scope it asked with. */
export type StoredRequester =
  | { keyId: string; kind: "api_key" }
  | { agentSessionId: string | null; kind: "agent"; userId: string }
  | { consentId: string; kind: "oauth"; scope: Scope };

type StoredRun =
  | { state: "running" }
  | { outcome: string | null; sealed: JsonValue; state: "succeeded" }
  | { error: string; state: "failed" }
  | { state: "unknown" };

export type ApprovalState =
  | { status: "pending" }
  | { status: "expired" }
  | { decidedAt: Date; status: "rejected" }
  | { decidedAt: Date; run: StoredRun; status: "approved" };

const decidedAtOf = (row: StoredApproval) => {
  if (row.decidedAt === null) {
    throw new Error(`Approval ${row.id} is ${row.status} but has no decided_at.`);
  }

  return row.decidedAt;
};

export const requesterOf = (row: StoredApproval) => {
  switch (row.requesterKind) {
    case "api_key": {
      return { keyId: row.requesterId, kind: "api_key" } satisfies StoredRequester;
    }

    case "agent": {
      return {
        agentSessionId: row.agentSessionId,
        kind: "agent",
        userId: row.requesterId,
      } satisfies StoredRequester;
    }

    case "oauth": {
      if (row.requesterScope === null) {
        throw new Error(`Approval ${row.id} is an app's but has no requester_scope.`);
      }

      return {
        consentId: row.requesterId,
        kind: "oauth",
        scope: row.requesterScope,
      } satisfies StoredRequester;
    }

    default: {
      throw row.requesterKind satisfies never;
    }
  }
};

/** Whom an allowance for the asker would name; null once our agent's session is gone. */
export const allowanceAgentOf = (requester: StoredRequester) => {
  switch (requester.kind) {
    case "api_key": {
      return { keyId: requester.keyId, kind: "api_key" } satisfies AllowanceAgent | null;
    }

    case "agent": {
      return (
        requester.agentSessionId === null
          ? null
          : { agentSessionId: requester.agentSessionId, kind: "agent" }
      ) satisfies AllowanceAgent | null;
    }

    case "oauth": {
      return { appId: requester.consentId, kind: "oauth" } satisfies AllowanceAgent | null;
    }

    default: {
      throw requester satisfies never;
    }
  }
};

const runOf = (row: StoredApproval, decidedAt: Date, now: Date) => {
  if (row.error !== null) {
    return { error: row.error, state: "failed" } satisfies StoredRun;
  }

  if (row.result !== null) {
    return { outcome: row.outcome, sealed: row.result, state: "succeeded" } satisfies StoredRun;
  }

  return (
    now.getTime() < decidedAt.getTime() + RUN_DEADLINE_MS
      ? { state: "running" }
      : { state: "unknown" }
  ) satisfies StoredRun;
};

export const approvalStateAt = (row: StoredApproval, now: Date) => {
  switch (row.status) {
    case "pending": {
      return (
        row.expiresAt <= now ? { status: "expired" } : { status: "pending" }
      ) satisfies ApprovalState;
    }

    case "rejected": {
      return { decidedAt: decidedAtOf(row), status: "rejected" } satisfies ApprovalState;
    }

    case "approved": {
      const decidedAt = decidedAtOf(row);

      return {
        decidedAt,
        run: runOf(row, decidedAt, now),
        status: "approved",
      } satisfies ApprovalState;
    }

    default: {
      throw row.status satisfies never;
    }
  }
};

const conflict = (reason: string) => ({ code: "CONFLICT", reason }) satisfies Refusal;
const forbidden = (reason: string) => ({ code: "FORBIDDEN", reason }) satisfies Refusal;

const DECIDED = {
  approved: "This change was already approved.",
  expired: "This approval expired: ask the agent to make the change again.",
  rejected: "This change was rejected.",
} satisfies Record<Exclude<ApprovalStatus, "pending">, string>;

/** Why an approval no longer waiting can't be decided: the same for a direct call and a lost race. */
export const refusalOf = (state: Exclude<ApprovalState, { status: "pending" }>) =>
  conflict(DECIDED[state.status]);

export const SESSION_ENDED = "This agent session has ended.";

export const requesterRefusal = (row: Pick<StoredApproval, "requesterLabel">, why: string) =>
  conflict(`${row.requesterLabel} can't make this change: ${why}`);

/** Why the credential that asked can no longer act (revoked, ended), or null while it can. */
export type AskerGone = string | null;

const storedInput = async (row: Pick<StoredApproval, "id" | "input" | "organizationId">) => {
  try {
    const text = await openSecret(row.input, approvalInputAad(row.organizationId, row.id));

    return jsonObjectSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

interface Held {
  input: JsonObject | null;
  tool: AgentToolInfo | undefined;
}

const heldIn = async (row: StoredApproval) => ({
  input: await storedInput(row),
  tool: agentToolAt(row.procedure),
});

const APPROVE_ACCESS = procedureAccess("approvals", "approve");
const REJECT_ACCESS = procedureAccess("approvals", "reject");

type Verdict<TOk extends object> = ({ ok: true } & TOk) | ({ ok: false } & Refusal);

const deciderRefusal = (reader: WorkspaceContext, access: Access, action: string) => {
  const people = accessRefusal(reader, access);

  if (people !== null) {
    return forbidden(people);
  }

  const admin = adminRefusal(reader, action);

  return admin === null ? null : forbidden(admin);
};

const approverRefusal = (reader: WorkspaceContext) =>
  deciderRefusal(reader, APPROVE_ACCESS, "approve changes agents ask for");

/** Whether the reader may approve at all, before anything about one approval is read. */
export const mayApprove = (reader: WorkspaceContext) => approverRefusal(reader) === null;

const approvabilityOf = (
  reader: WorkspaceContext,
  row: StoredApproval,
  { input, tool }: Held,
  askerGone: AskerGone,
) => {
  const decider = approverRefusal(reader);

  if (decider !== null) {
    return { ok: false, ...decider } satisfies Verdict<{ input: JsonObject; tool: AgentToolInfo }>;
  }

  if (!tool) {
    return {
      ok: false,
      ...conflict("Agents can no longer make this change, so it can't run."),
    } satisfies Verdict<{ input: JsonObject; tool: AgentToolInfo }>;
  }

  const access = accessRefusal(reader, tool.access);

  if (access !== null) {
    return {
      ok: false,
      ...forbidden(`You can't approve this change. ${access}`),
    } satisfies Verdict<{ input: JsonObject; tool: AgentToolInfo }>;
  }

  if (input === null || hashApprovalInput(input) !== row.inputHash) {
    return {
      ok: false,
      ...conflict(
        "This approval's change can't be read back as it was asked for, so it can't run.",
      ),
    } satisfies Verdict<{ input: JsonObject; tool: AgentToolInfo }>;
  }

  const requester = requesterOf(row);

  if (requester.kind === "agent" && requester.agentSessionId === null) {
    return { ok: false, ...requesterRefusal(row, SESSION_ENDED) } satisfies Verdict<{
      input: JsonObject;
      tool: AgentToolInfo;
    }>;
  }

  if (askerGone !== null) {
    return { ok: false, ...requesterRefusal(row, askerGone) } satisfies Verdict<{
      input: JsonObject;
      tool: AgentToolInfo;
    }>;
  }

  return { input, ok: true, tool } satisfies Verdict<{ input: JsonObject; tool: AgentToolInfo }>;
};

/**
 * Whether `reader` may approve `row` as far as anything but the database can tell: what approve
 * refuses with. Only the requester's access now (approve reads it next) and a lost race remain.
 */
export const approvability = async (reader: WorkspaceContext, row: StoredApproval) =>
  approvabilityOf(reader, row, await heldIn(row), null);

export const rejectability = (reader: WorkspaceContext) => {
  const decider = deciderRefusal(reader, REJECT_ACCESS, "reject changes agents ask for");

  return (decider === null ? { ok: true } : { ok: false, ...decider }) satisfies Verdict<object>;
};

type Decide = Extract<Approval, { status: "pending" }>["decide"];

const verdictOf = (verdict: Verdict<object>) =>
  (verdict.ok ? { ok: true } : { ok: false, reason: verdict.reason }) satisfies Decide["approve"];

// WARNING: for our agent, the requester is the session, not its person: a job reading web pages must not read a key minted in a thread.
const askedBy = ({ actor, agentSession }: WorkspaceContext, row: StoredApproval) => {
  const requester = requesterOf(row);

  switch (requester.kind) {
    case "api_key": {
      return actor.type === "api_key" && actor.id === requester.keyId;
    }

    case "agent": {
      return (
        actor.type === "agent" &&
        actor.id === requester.userId &&
        requester.agentSessionId !== null &&
        agentSession?.id === requester.agentSessionId
      );
    }

    case "oauth": {
      return actor.type === "oauth" && actor.id === requester.consentId;
    }

    default: {
      throw requester satisfies never;
    }
  }
};

const succeeded = async (
  reader: WorkspaceContext,
  row: StoredApproval,
  { outcome, sealed }: { outcome: string | null; sealed: JsonValue },
) => {
  if (!isText(sealed) || !askedBy(reader, row)) {
    return { outcome, state: "succeeded" } satisfies Extract<ApprovalRun, { state: "succeeded" }>;
  }

  try {
    const result: JsonValue = JSON.parse(
      await openSecret(sealed, approvalResultAad(row.organizationId, row.id)),
    );

    return { outcome, result, state: "succeeded" } satisfies Extract<
      ApprovalRun,
      { state: "succeeded" }
    >;
  } catch {
    return { outcome, state: "succeeded" } satisfies Extract<ApprovalRun, { state: "succeeded" }>;
  }
};

const targetsIn = async (row: StoredApproval) => {
  if (row.targets === null) {
    return null;
  }

  try {
    return await openSecret(row.targets, approvalTargetsAad(row.organizationId, row.id));
  } catch {
    return null;
  }
};

const askedFields = async (row: StoredApproval, { input, tool }: Held) => ({
  agentSessionId: row.agentSessionId,
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  input: tool && input ? (maskWriteOnly(tool, input) ?? null) : null,
  procedure: row.procedure,
  requester: { kind: row.requesterKind, label: row.requesterLabel },
  summary: row.summary,
  targets: await targetsIn(row),
});

interface Decided {
  at: Date;
  byName: string | null;
}

const decidedFields = ({ at, byName }: Decided) => ({
  decidedAt: at.toISOString(),
  decidedByName: byName,
});

/** `askerGone`: read for a pending approval, so its card never offers what approve would refuse. */
export const approvalView = async (
  reader: WorkspaceContext,
  row: StoredApproval,
  now: Date,
  askerGone: AskerGone,
) => {
  const state = approvalStateAt(row, now);
  const held = await heldIn(row);
  const asked = await askedFields(row, held);

  switch (state.status) {
    case "pending": {
      return {
        ...asked,
        decide: {
          approve: verdictOf(approvabilityOf(reader, row, held, askerGone)),
          reject: verdictOf(rejectability(reader)),
        },
        expiresAt: row.expiresAt.toISOString(),
        status: "pending",
      } satisfies Approval;
    }

    case "expired": {
      return {
        ...asked,
        expiresAt: row.expiresAt.toISOString(),
        status: "expired",
      } satisfies Approval;
    }

    case "rejected": {
      return {
        ...asked,
        ...decidedFields({ at: state.decidedAt, byName: row.decidedByName }),
        status: "rejected",
      } satisfies Approval;
    }

    case "approved": {
      const { run } = state;

      return {
        ...asked,
        ...decidedFields({ at: state.decidedAt, byName: row.decidedByName }),
        byAllowance: row.byAllowance,
        run: run.state === "succeeded" ? await succeeded(reader, row, run) : run,
        status: "approved",
      } satisfies Approval;
    }

    default: {
      throw state satisfies never;
    }
  }
};

/** A person's approval, built from what ran, not read back: deleting the workspace takes it too. */
export const approvedView = async (
  reader: WorkspaceContext,
  row: StoredApproval,
  decided: Decided,
  ran: Ran,
) =>
  ({
    ...(await askedFields(row, await heldIn(row))),
    ...decidedFields(decided),
    byAllowance: false,
    run: ran.state === "succeeded" ? await succeeded(reader, row, ran) : ran,
    status: "approved",
  }) satisfies RanApproval;

export const rejectedView = async (row: StoredApproval, decided: Decided) =>
  ({
    ...(await askedFields(row, await heldIn(row))),
    ...decidedFields(decided),
    status: "rejected",
  }) satisfies RejectedApproval;

const lapsed = (now: Date) => lte(pendingApproval.expiresAt, now);

const stored = (status: StoredApprovalStatus) => eq(pendingApproval.status, status);

const waiting = (now: Date) =>
  sql<boolean>`(${stored("pending")} and ${gt(pendingApproval.expiresAt, now)})`;

/** Each lists exactly the rows `approvalStateAt` reads as that status. */
export const STATUS_FILTERS = {
  approved: () => stored("approved"),
  expired: (now: Date) => and(stored("pending"), lapsed(now)),
  pending: waiting,
  rejected: () => stored("rejected"),
} satisfies Record<ApprovalStatus, (now: Date) => SQL | undefined>;

/** Orders the approvals someone still has to decide before the rest. */
export const waitingFirst = (now: Date) => desc(waiting(now));

/**
 * Deletes approvals past the 90 days activity values are kept, all but one still waiting: a sealed
 * input, its targets and what a run answered are customer data, which belongs in its own database.
 */
export const pruneApprovals = async (now: Date) => {
  const cutoff = new Date(now.getTime() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);

  const pruned = await db
    .delete(pendingApproval)
    .where(and(lt(pendingApproval.createdAt, cutoff), or(not(stored("pending")), lapsed(now))))
    .returning({ id: pendingApproval.id });

  return pruned.length;
};
