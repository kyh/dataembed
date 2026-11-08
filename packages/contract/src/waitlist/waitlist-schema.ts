/**
 * The waitlist: who asked to join while sign-up is invite-only, and whether an operator let them
 * in.
 */
import { z } from "zod";

export const WAITLIST_STATUSES = ["pending", "approved"] as const;
export const waitlistStatusSchema = z.enum(WAITLIST_STATUSES);
export type WaitlistStatus = z.infer<typeof waitlistStatusSchema>;
