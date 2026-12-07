import type { ORPCError } from "@orpc/server";
import { ValidationError } from "@orpc/server";
import { toolNameOf } from "@repo/contract/agent-catalog";
import type { PendingApprovalData } from "@repo/contract/approval/approval-schema";
import { PENDING_APPROVAL, pendingApprovalData } from "@repo/contract/approval/approval-schema";
import { z } from "zod";

import { isORPCError } from "../error-status.ts";
import { databaseUnavailable } from "../errors.ts";
import { isDatabaseUnavailable } from "../postgres/driver-error.ts";

interface Issue {
  code?: string;
  message: string;
  path?: readonly (PropertyKey | { key: PropertyKey })[];
}

const isKeyed = (part: PropertyKey | { key: PropertyKey }): part is { key: PropertyKey } =>
  typeof part === "object";

const segment = (part: PropertyKey | { key: PropertyKey }) =>
  String(isKeyed(part) ? part.key : part);

export const invalidInputMessage = (
  toolName: string,
  issues: readonly Issue[],
  inputs?: readonly string[],
) => {
  const described = issues.map((issue) => {
    const path = issue.path?.map(segment).join(".") ?? "";

    return path ? `${path}: ${issue.message}` : issue.message;
  });

  const takes =
    inputs && issues.some((issue) => issue.code === "unrecognized_keys")
      ? `. It takes ${inputs.length > 0 ? inputs.join(", ") : "no input"}`
      : "";

  return `Invalid input for ${toolName}: ${described.join("; ")}${takes}`;
};

const APPROVALS_GET = toolNameOf(["approvals", "get"]);

const pendingMessage = (toolName: string, approval: PendingApprovalData["approval"]) =>
  `${toolName} hasn't run: it can't be undone, so it waits for an owner or admin of the workspace to approve it in dataembed (approval ${approval.id}: ${approval.summary}). Tell the person; don't call it again. ${APPROVALS_GET} with {"approvalId": "${approval.id}"} says whether it ran, and what it answered.`;

/**
 * What became of one agent tool call. `text` is what the agent reads, whatever happened; MCP and the
 * copilot read the rest as data (a held call's approval), never out of the text.
 */
export const agentCallOutcomeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ran"), text: z.string() }),
  z.strictObject({
    approval: pendingApprovalData.shape.approval,
    kind: z.literal("held"),
    text: z.string(),
  }),
  z.strictObject({
    guidance: z
      .string()
      .optional()
      .describe("What the agent should do next, apart from what went wrong"),
    kind: z.literal("failed"),
    text: z.string(),
  }),
]);

export type AgentCallOutcome = z.infer<typeof agentCallOutcomeSchema>;

/** A call held for an approval, as the agent that made it reads it. */
export const heldOutcome = (toolName: string, approval: PendingApprovalData["approval"]) =>
  ({
    approval,
    kind: "held",
    text: pendingMessage(toolName, approval),
  }) satisfies AgentCallOutcome;

const FIX_INPUT = "Fix each input named, then call again.";

const RETRY_ONCE =
  "This failed on our side, not because of the call. Try again once; if it fails again, tell the person it isn't working.";

const handlerGuidance = z.object({ guidance: z.string() });

const guidanceOf = (cause: ORPCError<string, unknown>) => {
  const given = handlerGuidance.safeParse(cause.data);

  if (given.success) {
    return given.data.guidance;
  }

  return cause.cause instanceof ValidationError ? FIX_INPUT : undefined;
};

/** A failed call's text as the agent reads it: what went wrong, then its guidance. */
export const failureText = ({ guidance, text }: { guidance?: string | undefined; text: string }) =>
  guidance === undefined ? text : `${text}\n\nGuidance: ${guidance}`;

const isOutputSlip = (cause: ORPCError<string, unknown>) =>
  cause.cause instanceof ValidationError && cause.code !== "BAD_REQUEST";

export const outcomeOfError: (
  toolName: string,
  cause: unknown,
) => Exclude<AgentCallOutcome, { kind: "ran" }> = (toolName: string, cause: unknown) => {
  if (isORPCError(cause) && !isOutputSlip(cause)) {
    const pending = pendingApprovalData.safeParse(cause.data);

    if (cause.code === PENDING_APPROVAL && pending.success) {
      const { approval } = pending.data;

      return heldOutcome(toolName, approval);
    }

    const text =
      cause.cause instanceof ValidationError
        ? invalidInputMessage(toolName, cause.cause.issues)
        : cause.message;

    return { guidance: guidanceOf(cause), kind: "failed", text };
  }

  console.error(`[agent-tools] ${toolName} failed`, cause);

  return {
    guidance: RETRY_ONCE,
    kind: "failed",
    text: isDatabaseUnavailable(cause)
      ? databaseUnavailable(cause).message
      : `${toolName} failed unexpectedly.`,
  };
};
