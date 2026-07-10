import { searchEnrichmentFormatEnum } from "@repo/db/drizzle-schema";
import { z } from "zod";

export const categoryEnum = z.enum(["people", "companies", "research", "articles", "posts"]);

export type Category = z.infer<typeof categoryEnum>;

export const createSearchSessionInput = z.object({
  originalQuery: z.string().min(1, "Original query is required"),
  category: categoryEnum.optional(),
  notes: z.string().optional(),
});

export type CreateSearchSessionInput = z.infer<typeof createSearchSessionInput>;

export const sessionIdInput = z.object({
  sessionId: z.string().uuid(),
});

export type SessionIdInput = z.infer<typeof sessionIdInput>;

export const renameSessionInput = sessionIdInput.extend({
  title: z.string().trim().min(1, "Title is required").max(120),
});

export type RenameSessionInput = z.infer<typeof renameSessionInput>;

export const claimSessionsInput = z.object({
  sessionIds: z.array(z.string().uuid()).min(1).max(20),
});

export type ClaimSessionsInput = z.infer<typeof claimSessionsInput>;

export const addCriterionInput = sessionIdInput.extend({
  label: z.string().min(1, "Label is required").max(80),
  description: z.string().max(500).optional(),
});

export type AddCriterionInput = z.infer<typeof addCriterionInput>;

export const addEnrichmentInput = sessionIdInput.extend({
  label: z.string().min(1, "Label is required").max(80),
  description: z.string().max(500).optional(),
  format: z.enum(searchEnrichmentFormatEnum.enumValues).default("text"),
});

export type AddEnrichmentInput = z.infer<typeof addEnrichmentInput>;

export const listSearchSessionsInput = z.object({
  limit: z.number().int().min(1).max(100).default(20),
});

export type ListSearchSessionsInput = z.infer<typeof listSearchSessionsInput>;
