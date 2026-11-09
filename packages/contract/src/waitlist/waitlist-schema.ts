import { z } from "zod";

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

export const waitlistEntrySchema = z.discriminatedUnion("status", [
  z.object({ ...entryFields, status: z.literal("pending") }),
  z.object({
    ...entryFields,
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
