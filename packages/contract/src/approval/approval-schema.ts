/**
 * Approvals: an irreversible write an agent asked for, held until a person approves or rejects
 * it, or it expires.
 */
import { z } from "zod";

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

/** Who asked: an API key, an app connected over OAuth, or the copilot for its person. */
export const APPROVAL_REQUESTER_KINDS = ["api_key", "oauth", "copilot"] as const;
export const approvalRequesterKindSchema = z.enum(APPROVAL_REQUESTER_KINDS);
export type ApprovalRequesterKind = z.infer<typeof approvalRequesterKindSchema>;
