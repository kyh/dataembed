import type { ServerContext } from "@modelcontextprotocol/server";
import {
  CLIENT_CAPABILITIES_META_KEY,
  createRequestStateCodec,
  inputRequired,
} from "@modelcontextprotocol/server";
import { roleCeiling, scopeReaches } from "@repo/contract/access";
import { toolNameOf } from "@repo/contract/agent-catalog";
import { APPROVAL_TTL_MS } from "@repo/contract/approval/approval-schema";
import { approvalsHref } from "@repo/contract/workspace/workspace-paths";
import { z } from "zod";

import type { AgentCallOutcome } from "../agent-tools/call-outcome.ts";
import { heldOutcome } from "../agent-tools/call-outcome.ts";
import { callAgentTool } from "../agent-tools/call.ts";
import { findAgentTool } from "../agent-tools/registry.ts";
import { deriveSecret } from "../crypto/derive-secret.ts";
import type { CredentialPrincipal } from "../orpc-context.ts";
import { ownSlugOf } from "../workspace/resolve-workspace.ts";
import { credentialWorkspace } from "../workspace/workspace-context.ts";

const APPROVAL_INPUT = "approval";

const APPROVALS_GET = toolNameOf(["approvals", "get"]);

const askedState = z.object({ approvalId: z.uuid(), tool: z.string() });

type AskedState = z.infer<typeof askedState>;

const urlElicitation = z.object({ elicitation: z.object({ url: z.looseObject({}) }) });

const envelopeOf = z.record(z.string(), z.unknown()).optional();

const readApproval = z.object({
  approval: z.object({
    expiresAt: z.string().optional(),
    id: z.string(),
    run: z.object({ state: z.string() }).optional(),
    status: z.string(),
    summary: z.string(),
  }),
});

const codecFor = (principal: CredentialPrincipal) => {
  const { actor } = credentialWorkspace(principal);

  return createRequestStateCodec<AskedState>({
    bind: () => `${actor.kind}:${actor.id}`,
    key: deriveSecret("mcp-request-state"),
    ttlSeconds: APPROVAL_TTL_MS / 1000,
  });
};

/** The `requestState` check for one credential's requests: state minted for another is refused. */
export const approvalStateVerifier =
  (principal: CredentialPrincipal) => async (state: string, ctx: ServerContext) =>
    await codecFor(principal).verify(state, ctx);

const opensUrls = ({ mcpReq }: ServerContext) =>
  urlElicitation.safeParse(envelopeOf.parse(mcpReq.envelope)?.[CLIENT_CAPABILITIES_META_KEY])
    .success;

const answered = ({ mcpReq }: ServerContext) =>
  mcpReq.inputResponses?.[APPROVAL_INPUT] !== undefined;

const decidesApprovals = (principal: CredentialPrincipal) =>
  scopeReaches(roleCeiling(credentialWorkspace(principal).role), "admin");

interface Asking {
  ctx: ServerContext;
  origin: string;
  principal: CredentialPrincipal;
  toolName: string;
}

/**
 * A held call, put to a 2026-07-28 host that opens URLs as a link to the approvals, when the person
 * behind the credential is an owner or admin who can approve it there; null for any other caller,
 * which keeps the held result. The approval itself is still theirs to give, signed in.
 */
export const askToApprove = async (
  { ctx, origin, principal, toolName }: Asking,
  outcome: AgentCallOutcome,
) => {
  if (outcome.kind !== "held" || answered(ctx) || !opensUrls(ctx) || !decidesApprovals(principal)) {
    return null;
  }

  const { approval } = outcome;
  const url = new URL(approvalsHref(await ownSlugOf(principal)), origin).href;

  return inputRequired({
    inputRequests: {
      [APPROVAL_INPUT]: inputRequired.elicitUrl({
        message: `${approval.summary} can't be undone, so it waits for an owner or admin to approve it in dataembed. Approve or reject it there, then return here.`,
        url,
      }),
    },
    requestState: await codecFor(principal).mint({ approvalId: approval.id, tool: toolName }, ctx),
  });
};

/** The approval a retry after `askToApprove` comes back for, if this call is that retry. */
export const approvalAskedFor = ({ ctx, toolName }: Pick<Asking, "ctx" | "toolName">) => {
  if (!answered(ctx)) {
    return null;
  }

  const state = askedState.safeParse(ctx.mcpReq.requestState());

  return state.success && state.data.tool === toolName ? state.data.approvalId : null;
};

const ranText = (toolName: string, read: string) =>
  `${toolName} ran, approved in dataembed. Its answer is run.result: ${read}`;

const runningText = (toolName: string, approvalId: string, read: string) =>
  `${toolName} was approved in dataembed and is still running. Read its answer later with ${APPROVALS_GET} and approvalId ${approvalId}: ${read}`;

const unfinishedText = (toolName: string, status: string, run: string | undefined, read: string) =>
  `${toolName} has no answer: its approval is ${status}${run === undefined ? "" : `, its run ${run}`}. ${read}`;

/** What became of a held call once the person came back from the approvals: never a second call. */
export const outcomeOfApproval = async (
  { origin, principal, toolName }: Omit<Asking, "ctx">,
  approvalId: string,
) => {
  const getTool = findAgentTool(APPROVALS_GET);

  if (!getTool) {
    throw new Error(`${APPROVALS_GET} is not an agent tool.`);
  }

  const read = await callAgentTool(principal, getTool, { approvalId }, origin);

  if (read.kind !== "ran") {
    return read;
  }

  const { approval } = readApproval.parse(JSON.parse(read.text));

  if (approval.status === "pending" && approval.expiresAt !== undefined) {
    return heldOutcome(toolName, {
      expiresAt: approval.expiresAt,
      id: approval.id,
      summary: approval.summary,
    });
  }

  if (approval.run?.state === "succeeded") {
    return { kind: "ran", text: ranText(toolName, read.text) } satisfies AgentCallOutcome;
  }

  if (approval.run?.state === "running") {
    return {
      kind: "ran",
      text: runningText(toolName, approval.id, read.text),
    } satisfies AgentCallOutcome;
  }

  return {
    kind: "failed",
    text: unfinishedText(toolName, approval.status, approval.run?.state, read.text),
  } satisfies AgentCallOutcome;
};
