import { z } from "zod";

/** RFC 5321's path limit. */
export const EMAIL_MAX_LENGTH = 254;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH)
  .check(z.email())
  .describe("An email address (compared case-insensitively)");
