import { searchEnrichmentFormatEnum, searchSessionStatusEnum } from "@repo/db/drizzle-schema";
import { z } from "zod";

export const categoryEnum = z.enum(["people", "companies", "research", "articles", "posts"]);

export type Category = z.infer<typeof categoryEnum>;

export const createSearchSessionInput = z.object({
  originalQuery: z.string().min(1, "Original query is required"),
  category: categoryEnum.optional(),
  notes: z.string().optional(),
});

export type CreateSearchSessionInput = z.infer<typeof createSearchSessionInput>;

export const getSearchSessionInput = z.object({
  sessionId: z.string().uuid(),
});

export type GetSearchSessionInput = z.infer<typeof getSearchSessionInput>;

export const startRunInput = z.object({
  sessionId: z.string().uuid(),
});

export type StartRunInput = z.infer<typeof startRunInput>;

export const addCriterionInput = z.object({
  sessionId: z.string().uuid(),
  label: z.string().min(1, "Label is required").max(80),
  description: z.string().max(500).optional(),
});

export type AddCriterionInput = z.infer<typeof addCriterionInput>;

export const addEnrichmentInput = z.object({
  sessionId: z.string().uuid(),
  label: z.string().min(1, "Label is required").max(80),
  description: z.string().max(500).optional(),
  format: z.enum(searchEnrichmentFormatEnum.enumValues).default("text"),
});

export type AddEnrichmentInput = z.infer<typeof addEnrichmentInput>;

export const deleteSessionInput = z.object({
  sessionId: z.string().uuid(),
});

export type DeleteSessionInput = z.infer<typeof deleteSessionInput>;

export const listSearchSessionsInput = z.object({
  status: z.enum(searchSessionStatusEnum.enumValues).optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

export type ListSearchSessionsInput = z.infer<typeof listSearchSessionsInput>;
