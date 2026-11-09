import { z } from "zod";

import { jsonValueSchema } from "../crm/value-schema";

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_REQUESTER_KINDS = ["agent", "api_key", "oauth"] as const;
export const approvalRequesterKindSchema = z.enum(APPROVAL_REQUESTER_KINDS);
export type ApprovalRequesterKind = z.infer<typeof approvalRequesterKindSchema>;

export const APPROVAL_TTL_MS = 24 * 60 * 60_000;

export const PENDING_APPROVAL = "PENDING_APPROVAL";

export const pendingApprovalData = z.object({
  approval: z.object({ expiresAt: z.string(), id: z.string(), summary: z.string() }),
});
export type PendingApprovalData = z.infer<typeof pendingApprovalData>;

export const approvalSchema = z.object({
  agentSessionId: z.string().nullable(),
  /** An owner or admin, signed in, who could make the change themselves, while it waits. */
  canApprove: z.boolean(),
  canReject: z.boolean(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedByName: z.string().nullable(),
  error: z.string().nullable(),
  expiresAt: z.string(),
  id: z.string(),
  input: jsonValueSchema.nullable(),
  procedure: z.string(),
  requester: z.object({
    kind: approvalRequesterKindSchema,
    label: z.string(),
  }),
  /** Only for the credential that asked, else null. */
  result: jsonValueSchema.nullable(),
  /** `expired` once a pending one is past `expiresAt`, whatever is stored. */
  status: approvalStatusSchema,
  summary: z.string(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const listApprovalsInput = z.object({
  status: approvalStatusSchema.optional().describe("Only the approvals in this state"),
});

export const approvalRefInput = z.object({
  approval: z
    .uuid()
    .describe("The approval's id, as a PENDING_APPROVAL error or approvals_list gives it"),
});
