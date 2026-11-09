import { toolNameOf } from "@repo/contract/agent-catalog";
import type { PendingApprovalData } from "@repo/contract/approval/approval-schema";
import { PENDING_APPROVAL, pendingApprovalData } from "@repo/contract/approval/approval-schema";
import { ORPCError, ValidationError } from "@orpc/server";

interface Issue {
  message: string;
  path?: readonly (PropertyKey | { key: PropertyKey })[];
}

const isKeyed = (part: PropertyKey | { key: PropertyKey }): part is { key: PropertyKey } =>
  typeof part === "object";

const segment = (part: PropertyKey | { key: PropertyKey }) =>
  String(isKeyed(part) ? part.key : part);

export const invalidInputMessage = (toolName: string, issues: readonly Issue[]) => {
  const described = issues.map((issue) => {
    const path = issue.path?.map(segment).join(".") ?? "";
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return `Invalid input for ${toolName}: ${described.join("; ")}`;
};

const APPROVALS_GET = toolNameOf(["approvals", "get"]);

const pendingMessage = (toolName: string, { approval }: PendingApprovalData) =>
  `${toolName} hasn't run: it can't be undone, so it waits for an owner or admin of the workspace to approve it in dataembed (approval ${approval.id}: ${approval.summary}). Tell the person; don't call it again. ${APPROVALS_GET} with {"approval": "${approval.id}"} says whether it ran, and what it answered.`;

const PENDING_APPROVAL_ID =
  /^\w+ hasn't run: it can't be undone, so it waits for an owner or admin of the workspace to approve it in dataembed \(approval (?<id>[\da-f-]{36}): /u;

/** How the copilot tells a held call from a failed one: a thread's history keeps only the text. */
export const pendingApprovalIdIn = (message: string) =>
  PENDING_APPROVAL_ID.exec(message)?.groups?.id ?? null;

// Service errors carry messages written for callers and pass through; other faults stay in the log.
export const agentToolErrorMessage = (toolName: string, cause: unknown) => {
  if (cause instanceof ORPCError) {
    const pending = pendingApprovalData.safeParse(cause.data);
    if (cause.code === PENDING_APPROVAL && pending.success) {
      return pendingMessage(toolName, pending.data);
    }
    return cause.cause instanceof ValidationError
      ? invalidInputMessage(toolName, cause.cause.issues)
      : cause.message;
  }
  console.error(`[agent-tools] ${toolName} failed`, cause);
  return `${toolName} failed unexpectedly. Try again, or tell the person it isn't working.`;
};
