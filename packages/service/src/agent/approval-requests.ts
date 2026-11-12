// The approvals gate. A held input is sealed (it may carry customer data and secrets) and hashed,
// so an approval's replay runs exactly the call that was asked for.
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
  ApprovalRequesterKind,
  PendingApprovalData,
} from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS, PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { canonicalJson } from "@repo/contract/crm/value-text";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { db } from "@repo/db/drizzle-client";
import { pendingApproval } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { sealSecret } from "../crypto/secret-box";
import type { CredentialPrincipal, ORPCContext } from "../orpc-context";
import { isCredential } from "../orpc-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AGENT_ACTOR_NAMES, credentialWorkspace } from "../workspace/workspace-context";
import { targetsOf } from "./approval-describers";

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
      return { agentSessionId: null, id, kind: "api_key", label: name, scope: null };
    }
    case "agent": {
      const { agentSessionId, sessionKind, userId } = principal;
      const person = await db.query.user.findFirst({
        columns: { name: true },
        where: { id: userId },
      });
      const name = AGENT_ACTOR_NAMES[sessionKind];
      const label = person ? `${name} via ${person.name}` : name;
      return { agentSessionId, id: userId, kind: "agent", label, scope: null };
    }
    case "oauth": {
      const { consentId, name } = principal.grant;
      return {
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

/** Input the procedure refuses passes: the router's validation answers it, as for anyone. */
export const holdForApproval = async ({ access, context, input, workspace }: Call) => {
  const { principal } = context;
  // A person signed in approves their own changes by making them.
  if (!isCredential(principal) || !isIrreversible(access)) {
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
  const procedure = procedureNameOf(tool.path);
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
  const { organizationId } = workspace;
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
  const summary = callTitle(tool, maskWriteOnly(tool, own));
  const targets = await targetsOf(workspace, procedure, own);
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
    requesterScope: requester.scope,
    summary,
    targets: targets === null ? null : sealSecret(targets, approvalTargetsAad(organizationId, id)),
  });
  throw pendingApprovalError({ expiresAt: expiresAt.toISOString(), id, summary });
};
