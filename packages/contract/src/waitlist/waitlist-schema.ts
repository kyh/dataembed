import { z } from "zod";

import { emailDeliverySchema } from "../email-delivery";
import { emailSchema } from "../workspace/workspace-schema";

export const WAITLIST_STATUSES = ["pending", "approved"] as const;
export const waitlistStatusSchema = z.enum(WAITLIST_STATUSES);
export type WaitlistStatus = z.infer<typeof waitlistStatusSchema>;

export const OPERATOR_PATH = "/operator";

/** Also the `?error=` a refused GitHub sign-in lands with. */
export const SIGN_UP_NOT_APPROVED = "SIGN_UP_NOT_APPROVED";

export const waitlistEmailInput = z.object({ email: emailSchema });
export type WaitlistEmailInput = z.infer<typeof waitlistEmailInput>;

const entryFields = {
  createdAt: z.string(),
  email: z.string(),
  signedUp: z.boolean(),
};

export const approvedWaitlistEntrySchema = z.object({
  ...entryFields,
  approvedAt: z.string(),
  status: z.literal("approved"),
});
export type ApprovedWaitlistEntry = z.infer<typeof approvedWaitlistEntrySchema>;

export const waitlistEntrySchema = z.discriminatedUnion("status", [
  z.object({ ...entryFields, status: z.literal("pending") }),
  approvedWaitlistEntrySchema,
]);
export type WaitlistEntry = z.infer<typeof waitlistEntrySchema>;

export const waitlistApprovedSchema = z.object({
  entry: approvedWaitlistEntrySchema,
  outcome: z.discriminatedUnion("kind", [
    /** This call let it in, and emailed it a link to sign up, or tried to. */
    z.object({ emailDelivery: emailDeliverySchema, kind: z.literal("approved") }),
    /** It was let in before: nothing is sent again. */
    z.object({ kind: z.literal("already_approved") }),
  ]),
});
export type WaitlistApproved = z.infer<typeof waitlistApprovedSchema>;
export type WaitlistOutcome = WaitlistApproved["outcome"];

export const waitlistEntriesSchema = z.object({
  /** Those waiting first, oldest first; then those let in, latest first. */
  entries: z.array(waitlistEntrySchema),
});
export type WaitlistEntries = z.infer<typeof waitlistEntriesSchema>;
