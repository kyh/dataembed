/**
 * The approvals gate (README "Undo first, approve what can't be undone"): any principal but a
 * person signed in to the app (an API key, a connected app, one of our agent's sessions) that
 * calls an `irreversible` procedure gets an approval instead of a run. Its input is sealed, since
 * it may carry customer data and secrets, and hashed; people see a summary with its secrets
 * masked; and the call fails with PENDING_APPROVAL naming the approval. Once an owner or admin
 * approves it (`approvals.ts`), it runs through the router as the one that asked, and the gate lets
 * exactly that call through: the procedure it holds, with the input whose hash it stored.
 */
import { createHash, randomUUID } from "node:crypto";

import type { Access } from "@repo/contract/access";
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
  ApprovalRequesterKind,
  PendingApprovalData,
} from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS, PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isJsonObject, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { sealSecret } from "../crypto/secret-box";
import type { ORPCContext, RequestPrincipal } from "../orpc-context";

/** The principals the gate holds: everyone who acts in a workspace but a person signed in. */
export type GatedPrincipal = Extract<RequestPrincipal, { kind: "api_key" | "copilot" | "oauth" }>;

let toolsByAccess: ReadonlyMap<Access, AgentToolInfo> | null = null;

/**
 * The irreversible agent tool a procedure is, by its declared access: the router's middleware has
 * no path for a call made in-process. oRPC gives a router's procedures their contract's own meta,
 * so the access a procedure declares is the very object its catalog entry holds; reads may share
 * one, but each irreversible procedure declares its own (`approvals.test.ts` checks each).
 */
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

/** Where an approval's sealed result is bound. */
export const approvalResultAad = (organizationId: string, id: string) =>
  `${organizationId}:pending_approval:${id}:result`;

/** JSON with every object's keys in order, so equal inputs hash alike however they were built. */
const canonicalJson = (value: JsonValue): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (isJsonObject(value)) {
    const fields = Object.keys(value)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] ?? null)}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value);
};

/** The sha256 of a call's own input, hex: what an approval stores and its replay must match. */
export const hashApprovalInput = (input: JsonObject) =>
  createHash("sha256").update(canonicalJson(input)).digest("hex");

/**
 * A call's own input, as an approval keeps it: its fields but the workspace it names (an approved
 * change runs in its workspace under the slug it has then).
 */
const ownFields = (fields: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "workspace"));

interface Requester {
  agentSessionId: string | null;
  id: string;
  kind: ApprovalRequesterKind;
  label: string;
}

/** Who asked, as the approval records them: the key, the grant, or the agent and its person. */
const requesterOf = async (principal: GatedPrincipal): Promise<Requester> => {
  switch (principal.kind) {
    case "api_key": {
      const { id, name } = principal.key;
      return { agentSessionId: null, id, kind: "api_key", label: name };
    }
    case "copilot": {
      const { agentSessionId, userId } = principal;
      const person = await db.query.user.findFirst({
        columns: { name: true },
        where: { id: userId },
      });
      const label = person ? `Copilot via ${person.name}` : "Copilot";
      return { agentSessionId, id: userId, kind: "copilot", label };
    }
    case "oauth": {
      const { consentId, name } = principal.grant;
      return { agentSessionId: null, id: consentId, kind: "oauth", label: name };
    }
    default: {
      throw principal satisfies never;
    }
  }
};

/**
 * The principal as the gate holds it, or null for a person signed in to the app, who approves
 * their own changes by making them. The anonymous and the refused never get this far: resolving
 * the workspace refuses them first.
 */
const gatedPrincipal = (principal: RequestPrincipal): GatedPrincipal | null => {
  switch (principal.kind) {
    case "api_key":
    case "copilot":
    case "oauth": {
      return principal;
    }
    case "anonymous":
    case "rejected":
    case "session": {
      return null;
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
  /** What the procedure declares; the gate holds it only when it is irreversible. */
  access: Access;
  context: ORPCContext;
  /**
   * The call's input as the router got it, before validation. Agents' calls are JSON; the gate
   * refuses anything else, which it could neither store nor replay.
   */
  input: unknown;
  organizationId: string;
}

/**
 * The approvals gate: holds an irreversible call by anyone but a person signed in for an owner's
 * or admin's approval, recording it and throwing PENDING_APPROVAL. It lets through the call an
 * approval runs (`context.approval`), and input the procedure refuses (the router's validation
 * answers that, as for anyone).
 */
export const holdForApproval = async ({ access, context, input, organizationId }: Call) => {
  const principal = gatedPrincipal(context.principal);
  if (principal === null || !isIrreversible(access)) {
    return;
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
  const procedure = tool.path.join(".");
  const inputHash = hashApprovalInput(own);
  if (context.approval !== undefined) {
    if (context.approval.procedure === procedure && context.approval.inputHash === inputHash) {
      return;
    }
    throw new ORPCError("FORBIDDEN", { message: "An approval runs only the change it approved." });
  }
  if (!ownInputOf(procedureAt(tool.path)).safeParse(own).success) {
    return;
  }
  const requester = await requesterOf(principal);
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
  const summary = callTitle(tool, maskWriteOnly(tool, own));
  await db.insert(pendingApproval).values({
    agentSessionId: requester.agentSessionId,
    expiresAt,
    id,
    input: sealSecret(JSON.stringify(own), approvalInputAad(organizationId, id)),
    inputHash,
    organizationId,
    procedure,
    requesterId: requester.id,
    requesterKind: requester.kind,
    requesterLabel: requester.label,
    summary,
  });
  throw pendingApprovalError({ expiresAt: expiresAt.toISOString(), id, summary });
};
