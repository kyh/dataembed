/**
 * Approvals: an irreversible write an agent asked for, held until a person approves or rejects
 * it, or it expires.
 */
import { z } from "zod";

import { jsonValueSchema } from "../crm/value-schema";

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

/** Who asked: an API key, an app connected over OAuth, or the copilot for its person. */
export const APPROVAL_REQUESTER_KINDS = ["api_key", "oauth", "copilot"] as const;
export const approvalRequesterKindSchema = z.enum(APPROVAL_REQUESTER_KINDS);
export type ApprovalRequesterKind = z.infer<typeof approvalRequesterKindSchema>;

/** How long an approval waits for a person before it expires unrun. */
export const APPROVAL_TTL_MS = 24 * 60 * 60_000;

/**
 * The code of the error an irreversible write by an agent fails with: it didn't run, and waits
 * as an approval (`pendingApprovalData`).
 */
export const PENDING_APPROVAL = "PENDING_APPROVAL";

/** The `data` of a PENDING_APPROVAL error: the approval the call waits as. */
export const pendingApprovalData = z.object({
  approval: z.object({ expiresAt: z.string(), id: z.string(), summary: z.string() }),
});
export type PendingApprovalData = z.infer<typeof pendingApprovalData>;

export const approvalSchema = z.object({
  /** The agent session that asked, when one did (the copilot, a job). */
  agentSessionId: z.string().nullable(),
  /**
   * Whether the caller may approve it now: an owner or admin, signed in, who could make the change
   * themselves, while it waits.
   */
  canApprove: z.boolean(),
  /** Whether the caller may reject it now: an owner or admin, signed in, while it waits. */
  canReject: z.boolean(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedByName: z.string().nullable(),
  /** Why running it failed once approved; null otherwise. */
  error: z.string().nullable(),
  expiresAt: z.string(),
  id: z.string(),
  /** The call's input with its secrets masked; null once it can't be read back. */
  input: jsonValueSchema.nullable(),
  /** The procedure it calls, as a contract path (`records.delete`). */
  procedure: z.string(),
  requester: z.object({
    kind: approvalRequesterKindSchema,
    /** As people are shown it: an API key's name, "Claude via Ada", "Copilot via Ada". */
    label: z.string(),
  }),
  /** What the change answered once it ran: only for the credential that asked, else null. */
  result: jsonValueSchema.nullable(),
  /** `expired` once a pending one is past `expiresAt`, whatever is stored. */
  status: approvalStatusSchema,
  /** The change in one line, secrets masked ("Delete records: people · 3 records"). */
  summary: z.string(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const listApprovalsInput = z.object({
  status: approvalStatusSchema.optional().describe("Only the approvals in this state"),
});

/** An approval, as `approvals.get`, `approve` and `reject` name it. */
export const approvalRefInput = z.object({
  approval: z
    .uuid()
    .describe("The approval's id, as a PENDING_APPROVAL error or approvals_list gives it"),
});
