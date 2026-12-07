import { createHash } from "node:crypto";

import type { Access, Scope } from "@repo/contract/access";
import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import { agentToolAt, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { AllowanceAgent } from "@repo/contract/allowance/allowance-schema";
import type {
  Approval,
  ApprovalRun,
  ApprovalStatus,
  RanApproval,
  RejectedApproval,
  StoredApprovalStatus,
} from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import { canonicalJson } from "@repo/contract/value/value-text";
import type { SQL } from "@repo/db";
import { and, desc, eq, gt, lt, lte, not, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { approvals } from "@repo/db/drizzle-schema";
import type { Sealed } from "@repo/db/sealed";

import { SESSION_ENDED } from "../agent/session-principal.ts";
import { API_KEY_GONE } from "../api-key/api-key-auth.ts";
import { CONNECTED_APP_REVOKED } from "../connected-app/connected-app-auth.ts";
import { openSecret } from "../crypto/secret-box.ts";
import type { Refusal } from "../errors.ts";
import { accessRefusal, adminRefusal, procedureAccess } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

// WARNING: these labels are sealed into stored ciphertext, not table names: changing one leaves every sealed row unreadable.
/** Where an approval's sealed input is bound, so it opens nowhere else. */
export const approvalInputAad = (workspaceId: string, id: string) =>
  `${workspaceId}:pending_approval:${id}:input`;

export const approvalResultAad = (workspaceId: string, id: string) =>
  `${workspaceId}:pending_approval:${id}:result`;

export const approvalAffectedRecordsAad = (workspaceId: string, id: string) =>
  `${workspaceId}:pending_approval:${id}:targets`;

/** Keys are sorted first, so equal inputs hash alike however they were built. */
export const hashApprovalInput = (input: JsonObject) =>
  createHash("sha256").update(canonicalJson(input)).digest("hex");

/**
 * Longer than the 90 s `maxDuration` of `/api/orpc` and `/api/v1`, the routes that serve
 * `approvals.approve`: no outcome by then means none is coming. Raise it with them.
 */
export const RUN_DEADLINE_MS = 5 * 60_000;

type ApprovalRow = typeof approvals.$inferSelect;

export type StoredApproval = Pick<
  ApprovalRow,
  | "affectedRecords"
  | "agentSessionId"
  | "apiKeyId"
  | "connectedAppId"
  | "createdAt"
  | "decidedAt"
  | "error"
  | "expiresAt"
  | "id"
  | "input"
  | "inputHash"
  | "outcome"
  | "procedure"
  | "requesterKind"
  | "requesterLabel"
  | "requesterScope"
  | "result"
  | "status"
  | "summary"
  | "userId"
  | "workspaceId"
> & { decidedByName: string | null };

/**
 * Who asked, by kind: only an app's replay needs the scope it asked with. `gone` once the
 * credential's row is deleted, with why it can't act again.
 */
export type StoredRequester =
  | { apiKeyId: string; kind: "api_key" }
  | { agentSessionId: string; kind: "agent_session"; userId: string }
  | { connectedAppId: string; kind: "connected_app"; scope: Scope }
  | { kind: "gone"; reason: string };

type StoredRun =
  | { state: "running" }
  | { outcome: string | null; sealed: Sealed; state: "succeeded" }
  | { error: string; state: "failed" }
  | { state: "unknown" };

/** What a run came to, as its approval records it. */
export type Ran = Extract<StoredRun, { state: "failed" | "succeeded" }>;

export type ApprovalState =
  | { status: "pending" }
  | { status: "expired" }
  | { decidedAt: Date; status: "rejected" }
  | { decidedAt: Date; run: StoredRun; status: "allowed" | "approved" };

const decidedAtOf = (row: StoredApproval) => {
  if (row.decidedAt === null) {
    throw new Error(`Approval ${row.id} is ${row.status} but has no decided_at.`);
  }

  return row.decidedAt;
};

const gone = (reason: string) => ({ kind: "gone", reason }) satisfies StoredRequester;

export const requesterOf = (row: StoredApproval) => {
  switch (row.requesterKind) {
    case "api_key": {
      return (
        row.apiKeyId === null ? gone(API_KEY_GONE) : { apiKeyId: row.apiKeyId, kind: "api_key" }
      ) satisfies StoredRequester;
    }

    case "agent_session": {
      return (
        row.agentSessionId === null || row.userId === null
          ? gone(SESSION_ENDED)
          : { agentSessionId: row.agentSessionId, kind: "agent_session", userId: row.userId }
      ) satisfies StoredRequester;
    }

    case "connected_app": {
      if (row.requesterScope === null) {
        throw new Error(`Approval ${row.id} is an app's but has no requester_scope.`);
      }

      return (
        row.connectedAppId === null
          ? gone(CONNECTED_APP_REVOKED)
          : { connectedAppId: row.connectedAppId, kind: "connected_app", scope: row.requesterScope }
      ) satisfies StoredRequester;
    }

    default: {
      const exhaustive: never = row.requesterKind;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Whom an allowance for the asker names. */
export const allowanceAgentOf = (requester: Exclude<StoredRequester, { kind: "gone" }>) => {
  switch (requester.kind) {
    case "api_key": {
      return { apiKeyId: requester.apiKeyId, kind: "api_key" } satisfies AllowanceAgent;
    }

    case "agent_session": {
      return {
        agentSessionId: requester.agentSessionId,
        kind: "agent_session",
      } satisfies AllowanceAgent;
    }

    case "connected_app": {
      return {
        connectedAppId: requester.connectedAppId,
        kind: "connected_app",
      } satisfies AllowanceAgent;
    }

    default: {
      const exhaustive: never = requester;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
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

    case "approved":
    case "allowed": {
      const decidedAt = decidedAtOf(row);

      return {
        decidedAt,
        run: runOf(row, decidedAt, now),
        status: row.status,
      } satisfies ApprovalState;
    }

    default: {
      const exhaustive: never = row.status;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const conflict = (reason: string) => ({ code: "CONFLICT", reason }) satisfies Refusal;
const forbidden = (reason: string) => ({ code: "FORBIDDEN", reason }) satisfies Refusal;

const DECIDED = {
  allowed: "This change already ran under an allowance.",
  approved: "This change was already approved.",
  expired: "This approval expired: ask the agent to make the change again.",
  rejected: "This change was rejected.",
} satisfies Record<Exclude<ApprovalStatus, "pending">, string>;

/** Why an approval no longer waiting can't be decided: the same for a direct call and a lost race. */
export const refusalOf = (state: Exclude<ApprovalState, { status: "pending" }>) =>
  conflict(DECIDED[state.status]);

export const requesterRefusal = (row: Pick<StoredApproval, "requesterLabel">, why: string) =>
  conflict(`${row.requesterLabel} can't make this change: ${why}`);

/** Why the credential that asked can no longer act (revoked, ended), or null while it can. */
export type AskerGone = string | null;

const storedInput = async (row: Pick<StoredApproval, "id" | "input" | "workspaceId">) => {
  try {
    const text = await openSecret(row.input, approvalInputAad(row.workspaceId, row.id));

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

  if (requester.kind === "gone") {
    return { ok: false, ...requesterRefusal(row, requester.reason) } satisfies Verdict<{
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
      return actor.kind === "api_key" && actor.id === requester.apiKeyId;
    }

    case "agent_session": {
      return (
        actor.kind === "agent_session" &&
        actor.id === requester.userId &&
        agentSession?.id === requester.agentSessionId
      );
    }

    case "connected_app": {
      return actor.kind === "connected_app" && actor.id === requester.connectedAppId;
    }

    case "gone": {
      return false;
    }

    default: {
      const exhaustive: never = requester;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const succeeded = async (
  reader: WorkspaceContext,
  row: StoredApproval,
  { outcome, sealed }: { outcome: string | null; sealed: Sealed },
) => {
  if (!askedBy(reader, row)) {
    return { outcome, state: "succeeded" } satisfies Extract<ApprovalRun, { state: "succeeded" }>;
  }

  try {
    const result = jsonValueSchema.parse(
      JSON.parse(await openSecret(sealed, approvalResultAad(row.workspaceId, row.id))),
    );

    return { outcome, result, state: "succeeded" } satisfies Extract<
      ApprovalRun,
      { state: "succeeded" }
    >;
  } catch {
    return { outcome, state: "succeeded" } satisfies Extract<ApprovalRun, { state: "succeeded" }>;
  }
};

const affectedRecordsIn = async (row: StoredApproval) => {
  if (row.affectedRecords === null) {
    return null;
  }

  try {
    return await openSecret(
      row.affectedRecords,
      approvalAffectedRecordsAad(row.workspaceId, row.id),
    );
  } catch {
    return null;
  }
};

const askedFields = async (row: StoredApproval, { input, tool }: Held) => ({
  affectedRecords: await affectedRecordsIn(row),
  agentSessionId: row.agentSessionId,
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  input: tool && input ? (maskWriteOnly(tool, input) ?? null) : null,
  procedure: row.procedure,
  requester: { kind: row.requesterKind, label: row.requesterLabel },
  summary: row.summary,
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
export const toApproval = async (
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

    case "approved":
    case "allowed": {
      const { run } = state;

      return {
        ...asked,
        ...decidedFields({ at: state.decidedAt, byName: row.decidedByName }),
        run: run.state === "succeeded" ? await succeeded(reader, row, run) : run,
        status: state.status,
      } satisfies Approval;
    }

    default: {
      const exhaustive: never = state;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** A person's approval, built from what ran, not read back: deleting the workspace takes it too. */
export const toRanApproval = async (
  reader: WorkspaceContext,
  row: StoredApproval,
  decided: Decided,
  ran: Ran,
) =>
  ({
    ...(await askedFields(row, await heldIn(row))),
    ...decidedFields(decided),
    run: ran.state === "succeeded" ? await succeeded(reader, row, ran) : ran,
    status: "approved",
  }) satisfies RanApproval;

export const toRejectedApproval = async (row: StoredApproval, decided: Decided) =>
  ({
    ...(await askedFields(row, await heldIn(row))),
    ...decidedFields(decided),
    status: "rejected",
  }) satisfies RejectedApproval;

const lapsed = (now: Date) => lte(approvals.expiresAt, now);

const stored = (status: StoredApprovalStatus) => eq(approvals.status, status);

const waiting = (now: Date) =>
  sql<boolean>`(${stored("pending")} and ${gt(approvals.expiresAt, now)})`;

/** Each lists exactly the rows `approvalStateAt` reads as that status. */
export const STATUS_FILTERS = {
  allowed: () => stored("allowed"),
  approved: () => stored("approved"),
  expired: (now: Date) => and(stored("pending"), lapsed(now)),
  pending: waiting,
  rejected: () => stored("rejected"),
} satisfies Record<ApprovalStatus, (now: Date) => SQL | undefined>;

/** Orders the approvals someone still has to decide before the rest. */
export const waitingFirst = (now: Date) => desc(waiting(now));

/**
 * Deletes approvals past the 90 days activity values are kept, all but one still waiting: a sealed
 * input, the records it hits and what a run answered are customer data, which belongs in its own database.
 */
export const pruneApprovals = async (now: Date, workspaceId?: string) => {
  const cutoff = new Date(now.getTime() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);

  const pruned = await db
    .delete(approvals)
    .where(
      and(
        workspaceId === undefined ? undefined : eq(approvals.workspaceId, workspaceId),
        lt(approvals.createdAt, cutoff),
        or(not(stored("pending")), lapsed(now)),
      ),
    )
    .returning({ id: approvals.id });

  return pruned.length;
};
