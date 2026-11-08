/**
 * The waitlist: who asked to join while sign-up is invite-only, and whether an operator let them
 * in.
 */
import { z } from "zod";

import { emailSchema } from "../workspace/workspace-schema";

export const WAITLIST_STATUSES = ["pending", "approved"] as const;
export const waitlistStatusSchema = z.enum(WAITLIST_STATUSES);
export type WaitlistStatus = z.infer<typeof waitlistStatusSchema>;

/** The page where operators see the waitlist and let people in. */
export const OPERATOR_PATH = "/operator";

/**
 * The code better-auth answers a sign-up with when the address may not sign up yet (`?error=` on
 * the page a refused GitHub sign-in lands on).
 */
export const SIGN_UP_NOT_APPROVED = "SIGN_UP_NOT_APPROVED";

/** An address joining the waitlist, or one an operator lets in. */
export const waitlistEmailInput = z.object({ email: emailSchema });
export type WaitlistEmailInput = z.infer<typeof waitlistEmailInput>;

const entryFields = {
  /** ISO timestamp: when it joined, or was let in without joining. */
  createdAt: z.string(),
  email: z.string(),
  /** Someone has signed up with the address. */
  signedUp: z.boolean(),
};

/** One address on the waitlist: waiting, or let in. */
export const waitlistEntrySchema = z.discriminatedUnion("status", [
  z.object({ ...entryFields, status: z.literal("pending") }),
  z.object({
    ...entryFields,
    /** ISO timestamp. */
    approvedAt: z.string(),
    status: z.literal("approved"),
  }),
]);
export type WaitlistEntry = z.infer<typeof waitlistEntrySchema>;

export const waitlistEntriesSchema = z.object({
  /** Those waiting first, oldest first; then those let in, latest first. */
  entries: z.array(waitlistEntrySchema),
});
export type WaitlistEntries = z.infer<typeof waitlistEntriesSchema>;
