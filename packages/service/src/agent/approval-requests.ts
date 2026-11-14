// The approvals gate. A held input is sealed (it may carry customer data and secrets) and hashed,
// so an approval's replay runs exactly the call that was asked for. A call an allowance lets
// through runs as it is, recorded as an approval decided ahead of time.
import { createHash, randomUUID } from "node:crypto";

import type { Access, Scope } from "@repo/contract/access";
import { isIrreversible } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import {
  agentCatalog,
  callTitle,
  maskWriteOnly,
  ownInputOf,
  procedureAt,
} from "@repo/contract/agent-catalog";
import type {
  AllowanceAgent,
  ApprovalRequesterKind,
  PendingApprovalData,
} from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS, PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { canonicalJson } from "@repo/contract/crm/value-text";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { sealSecret } from "../crypto/secret-box";
import type { CredentialPrincipal, ORPCContext } from "../orpc-context";
import { isCredential } from "../orpc-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AGENT_ACTOR_NAMES, credentialWorkspace } from "../workspace/workspace-context";
import { allowanceFor } from "./approval-allowances";
import { outcomeOf, targetsOf } from "./approval-describers";

let toolsByAccess: ReadonlyMap<Access, AgentToolInfo> | null = null;

// By declared access: the middleware has no path for an in-process call. oRPC hands a procedure its
// contract's own meta object, and each irreversible procedure declares its own (`approvals.test.ts`).
export const toolDeclaring = (access: Access) => {
  toolsByAccess ??= new Map(
    agentCatalog()
      .filter((tool) => isIrreversible(tool.access))
      .map((tool) => [tool.access, tool]),
  );
  return toolsByAccess.get(access);
};

/** Where an approval's sealed input is bound, so it opens nowhere else. */
export const approvalInputAad = (organizationId: string, id: string) =>
  `${organizationId}:pending_approval:${id}:input`;

export const approvalResultAad = (organizationId: string, id: string) =>
  `${organizationId}:pending_approval:${id}:result`;

export const approvalTargetsAad = (organizationId: string, id: string) =>
  `${organizationId}:pending_approval:${id}:targets`;

/** Keys are sorted first, so equal inputs hash alike however they were built. */
export const hashApprovalInput = (input: JsonObject) =>
  createHash("sha256").update(canonicalJson(input)).digest("hex");

/** Leaves out the workspace: an approved change runs under the slug it has then. */
const ownFields = (fields: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "workspace"));

interface Requester {
  /** Whom an allowance names: for our agent, its session rather than its person. */
  agent: AllowanceAgent;
  agentSessionId: string | null;
  id: string;
  kind: ApprovalRequesterKind;
  label: string;
  /** A connected app's: its replay is rebuilt from the consent, which can hold more. */
  scope: Scope | null;
}

const requesterOf = async (principal: CredentialPrincipal): Promise<Requester> => {
  switch (principal.kind) {
    case "api_key": {
      const { id, name } = principal.key;
      return {
        agent: { keyId: id, kind: "api_key" },
        agentSessionId: null,
        id,
        kind: "api_key",
        label: name,
        scope: null,
      };
    }
    case "agent": {
      const { agentSessionId, sessionKind, userId } = principal;
      const person = await db.query.user.findFirst({
        columns: { name: true },
        where: { id: userId },
      });
      const name = AGENT_ACTOR_NAMES[sessionKind];
      const label = person ? `${name} via ${person.name}` : name;
      return {
        agent: { agentSessionId, kind: "agent" },
        agentSessionId,
        id: userId,
        kind: "agent",
        label,
        scope: null,
      };
    }
    case "oauth": {
      const { consentId, name } = principal.grant;
      return {
        agent: { appId: consentId, kind: "oauth" },
        agentSessionId: null,
        id: consentId,
        kind: "oauth",
        label: name,
        scope: credentialWorkspace(principal).scope,
      };
    }
    default: {
      throw principal satisfies never;
    }
  }
};

const pendingApprovalError = (approval: PendingApprovalData["approval"]) =>
  new ORPCError(PENDING_APPROVAL, {
    data: { approval } satisfies PendingApprovalData,
    message: `This can't be undone, so it waits for an owner or admin of the workspace to approve it in dataembed (approval ${approval.id}: ${approval.summary}). It hasn't run; don't make the call again: approvals.get says whether it ran, and what it answered.`,
  });

interface Call {
  access: Access;
  context: ORPCContext;
  /** Agents' calls are JSON; anything else could be neither stored nor replayed, so it's refused. */
  input: unknown;
  workspace: WorkspaceContext;
}

/** What a run came to, as its approval records it. */
export type Ran =
  | { outcome: string | null; sealed: string; state: "succeeded" }
  | { error: string; state: "failed" };

interface RunningApproval {
  id: string;
  organizationId: string;
  procedure: string;
}

/** Its answer can carry a secret (a minted key), so it's sealed for the one that asked. */
export const ranOf = async (
  { id, organizationId, procedure }: RunningApproval,
  settled: PromiseSettledResult<unknown>,
): Promise<Ran> => {
  if (settled.status === "rejected") {
    if (settled.reason instanceof ORPCError) {
      return { error: settled.reason.message, state: "failed" };
    }
    console.error("[approvals] an approved change failed", settled.reason);
    return { error: "It failed unexpectedly.", state: "failed" };
  }
  // Apart from the call: the change ran, so a fault sealing its answer mustn't record it as failed.
  const sealed = await sealSecret(
    JSON.stringify(settled.value) ?? "null",
    approvalResultAad(organizationId, id),
  );
  const answer = jsonValueSchema.safeParse(settled.value);
  const outcome = answer.success ? outcomeOf(procedure, answer.data) : null;
  return { outcome, sealed, state: "succeeded" };
};

export const recordRun = async ({ id, organizationId }: RunningApproval, ran: Ran) => {
  await db
    .update(pendingApproval)
    .set(
      ran.state === "succeeded"
        ? { error: null, outcome: ran.outcome, result: ran.sealed }
        : { error: ran.error, outcome: null, result: null },
    )
    .where(and(eq(pendingApproval.organizationId, organizationId), eq(pendingApproval.id, id)));
};

/** What the procedure answers past the gate: oRPC's `next()`, its output beside its context. */
type Run<T> = () => T | PromiseLike<T>;

/** A promise either way: one that throws at once rejects it instead. */
const started = async <T>(run: Run<T>): Promise<T> => await run();

const outputOf = async (running: Promise<{ output: unknown }>) => {
  const { output } = await running;
  return output;
};

/**
 * The agent hears the call's own answer either way: a change that ran mustn't read as failed, and
 * be asked for again, because its record didn't land. Unrecorded, it reads unknown in time.
 */
const runAllowed = async <T extends { output: unknown }>(
  approval: RunningApproval,
  run: Run<T>,
): Promise<T> => {
  const running = started(run);
  const [settled] = await Promise.allSettled([outputOf(running)]);
  try {
    await recordRun(approval, await ranOf(approval, settled));
  } catch (error) {
    console.error("[approvals] an allowed change went unrecorded", error);
  }
  return running;
};

/**
 * Holds an irreversible call by anything but a person signed in, unless an allowance lets its
 * asker make it: then it runs now, as asked, within the asker's own access. Input the procedure
 * refuses passes: the router's validation answers it, as for anyone.
 */
export const holdForApproval = async <T extends { output: unknown }>(
  { access, context, input, workspace }: Call,
  run: Run<T>,
): Promise<T> => {
  const { principal } = context;
  // A person signed in approves their own changes by making them.
  if (!isCredential(principal) || !isIrreversible(access)) {
    return run();
  }
  const tool = toolDeclaring(access);
  if (!tool) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "An irreversible operation open to agents isn't one of the agent tools.",
    });
  }
  const fields = jsonObjectSchema.safeParse(input);
  if (!fields.success) {
    throw new ORPCError("BAD_REQUEST", { message: "This operation takes a JSON object." });
  }
  const own = ownFields(fields.data);
  const procedure = procedureNameOf(tool.path);
  const inputHash = hashApprovalInput(own);
  if (context.approval !== undefined) {
    if (context.approval.procedure === procedure && context.approval.inputHash === inputHash) {
      return run();
    }
    throw new ORPCError("FORBIDDEN", { message: "An approval runs only the change it approved." });
  }
  if (!ownInputOf(procedureAt(tool.path)).safeParse(own).success) {
    return run();
  }
  const requester = await requesterOf(principal);
  const { organizationId } = workspace;
  const allowance = await allowanceFor(organizationId, requester.agent, procedure);
  const id = randomUUID();
  const now = new Date();
  const summary = callTitle(tool, maskWriteOnly(tool, own));
  const targets = await targetsOf(workspace, procedure, own);
  const asked = {
    agentSessionId: requester.agentSessionId,
    id,
    input: await sealSecret(JSON.stringify(own), approvalInputAad(organizationId, id)),
    inputHash,
    organizationId,
    procedure,
    requesterId: requester.id,
    requesterKind: requester.kind,
    requesterLabel: requester.label,
    requesterScope: requester.scope,
    summary,
    targets:
      targets === null ? null : await sealSecret(targets, approvalTargetsAad(organizationId, id)),
  };
  if (allowance) {
    await db.insert(pendingApproval).values({
      ...asked,
      byAllowance: true,
      decidedAt: now,
      decidedBy: allowance.createdBy,
      expiresAt: now,
      status: "approved",
    });
    return runAllowed({ id, organizationId, procedure }, run);
  }
  const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS);
  await db.insert(pendingApproval).values({ ...asked, expiresAt });
  throw pendingApprovalError({ expiresAt: expiresAt.toISOString(), id, summary });
};
