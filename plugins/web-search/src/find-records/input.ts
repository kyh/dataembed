import { z } from "zod";

/** Bounds of a Find records request, shared by the action, its job and the form (client-safe). */
export const MIN_QUERY_CHARS = 3;
export const MAX_QUERY_CHARS = 2000;
export const MAX_LIMIT = 100;

export const findRecordsActionInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .optional()
    .describe("Most records to create (defaults to, and is capped by, the Max results setting)"),
  query: z
    .string()
    .trim()
    .min(MIN_QUERY_CHARS)
    .max(MAX_QUERY_CHARS)
    .describe("What to find, in plain words, e.g. 'Series A fintech startups in Berlin'"),
});
