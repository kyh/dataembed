import { z } from "zod";

import { jsonValueSchema } from "../crm/value-schema";

/** What a row stores. `expired` is read from its `expires_at`, never stored. */
export const STORED_APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type StoredApprovalStatus = (typeof STORED_APPROVAL_STATUSES)[number];

export const APPROVAL_STATUSES = [...STORED_APPROVAL_STATUSES, "expired"] as const;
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

const verdictSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), reason: z.string() }),
]);

const succeededRunSchema = z.object({
  /** What it came to, for everyone ("Deleted 0 records"); null for a change that says nothing. */
  outcome: z.string().nullable(),
  /** Only for the credential that asked; absent for anyone else. */
  result: jsonValueSchema.optional(),
  state: z.literal("succeeded"),
});
const failedRunSchema = z.object({ error: z.string(), state: z.literal("failed") });

/** How an approved change went. `unknown`: it stopped before saying, so it may have run. */
export const approvalRunSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }),
  succeededRunSchema,
  failedRunSchema,
  z.object({ state: z.literal("unknown") }),
]);
export type ApprovalRun = z.infer<typeof approvalRunSchema>;

const asked = {
  agentSessionId: z.string().nullable(),
  createdAt: z.string(),
  id: z.string(),
  input: jsonValueSchema.nullable(),
  procedure: z.string(),
  requester: z.object({
    kind: approvalRequesterKindSchema,
    label: z.string(),
  }),
  summary: z.string(),
  /** The records it hits by label, and ids no record had, as they stood when it was asked. */
  targets: z.string().nullable(),
};
const decided = {
  decidedAt: z.string(),
  /** Null once the person who decided is gone. */
  decidedByName: z.string().nullable(),
};

export const ranApprovalSchema = z.object({
  ...asked,
  ...decided,
  run: z.discriminatedUnion("state", [succeededRunSchema, failedRunSchema]),
  status: z.literal("approved"),
});
export type RanApproval = z.infer<typeof ranApprovalSchema>;

export const rejectedApprovalSchema = z.object({
  ...asked,
  ...decided,
  status: z.literal("rejected"),
});
export type RejectedApproval = z.infer<typeof rejectedApprovalSchema>;

/** `expired` once a pending one is past `expiresAt`, whatever is stored. */
export const approvalSchema = z.discriminatedUnion("status", [
  z.object({
    ...asked,
    /** What the reader may do now; a refusal says why, in the words the call would refuse with. */
    decide: z.object({ approve: verdictSchema, reject: verdictSchema }),
    expiresAt: z.string(),
    status: z.literal("pending"),
  }),
  z.object({ ...asked, ...decided, run: approvalRunSchema, status: z.literal("approved") }),
  rejectedApprovalSchema,
  z.object({ ...asked, expiresAt: z.string(), status: z.literal("expired") }),
]);
export type Approval = z.infer<typeof approvalSchema>;

export const listApprovalsInput = z.object({
  status: approvalStatusSchema.optional().describe("Only the approvals in this state"),
});

export const approvalRefInput = z.object({
  approval: z
    .uuid()
    .describe("The approval's id, as a PENDING_APPROVAL error or approvals_list gives it"),
});
