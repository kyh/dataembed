import { z } from "zod";

import { jsonValueSchema } from "../crm/value-schema";

/** What a row stores. `expired` is read from its `expires_at`, never stored. */
export const STORED_APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type StoredApprovalStatus = (typeof STORED_APPROVAL_STATUSES)[number];

export const APPROVAL_STATUSES = [...STORED_APPROVAL_STATUSES, "expired"] as const;
const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_REQUESTER_KINDS = ["agent", "api_key", "oauth"] as const;
const approvalRequesterKindSchema = z.enum(APPROVAL_REQUESTER_KINDS);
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
const approvalRunSchema = z.discriminatedUnion("state", [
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

const approved = {
  ...asked,
  ...decided,
  /** It ran at once under an allowance (decidedByName gave it), never waiting. */
  byAllowance: z.boolean(),
  status: z.literal("approved"),
};

export const ranApprovalSchema = z.object({
  ...approved,
  run: z.discriminatedUnion("state", [succeededRunSchema, failedRunSchema]),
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
  z.object({ ...approved, run: approvalRunSchema }),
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

export const approveInput = approvalRefInput.extend({
  always: z
    .boolean()
    .default(false)
    .describe(
      "Also allow the agent that asked this tool from now on: a thread or job until it ends, an API key or connected app until the allowance is revoked",
    ),
});
export type ApproveInput = z.infer<typeof approveInput>;

/** Whom an allowance lets through: one thread or job's session, one API key, one connected app. */
const allowanceAgentSchema = z.discriminatedUnion("kind", [
  z.object({ agentSessionId: z.string(), kind: z.literal("agent") }),
  z.object({ keyId: z.string(), kind: z.literal("api_key") }),
  z.object({ appId: z.string(), kind: z.literal("oauth") }),
]);
export type AllowanceAgent = z.infer<typeof allowanceAgentSchema>;

export const allowanceSchema = z.object({
  agent: allowanceAgentSchema,
  createdAt: z.string(),
  /** Null once the person who allowed it is gone. */
  createdByName: z.string().nullable(),
  id: z.string(),
  /** The tool, by its procedure (`records.delete`). */
  procedure: z.string(),
});
export type Allowance = z.infer<typeof allowanceSchema>;

export const allowanceRefInput = z.object({
  allowance: z.uuid().describe("The allowance's id, as approvals.allowances gives it"),
});
