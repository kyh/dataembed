import {
  matchVerdictEnum,
  searchQueryStatusEnum,
  searchSessionStatusEnum,
} from "@repo/db/drizzle-schema";
import { z } from "zod";

const metadataSchema = z.record(z.string(), z.unknown()).default({}).catch({});

const subqueryInput = z.union([
  z.string().min(1, "A search query must include at least one character"),
  z.object({
    query: z.string().min(1),
    reasoning: z.string().optional(),
    order: z.number().int().min(0).optional(),
    metadata: metadataSchema,
  }),
]);

export const categoryEnum = z.enum([
  "people",
  "companies",
  "research",
  "articles",
  "posts",
]);

export type Category = z.infer<typeof categoryEnum>;

export const createSearchSessionInput = z.object({
  originalQuery: z.string().min(1, "Original query is required"),
  normalizedQuery: z.string().min(1).optional(),
  notes: z.string().optional(),
  status: z.enum(searchSessionStatusEnum.enumValues).optional(),
  category: categoryEnum.optional(),
  metadata: metadataSchema,
  criteria: z
    .array(
      z.object({
        label: z.string().min(1, "Criteria label is required"),
        description: z.string().optional(),
        order: z.number().int().min(0).optional(),
        metadata: metadataSchema,
      }),
    )
    .optional(),
  subqueries: z.array(subqueryInput).optional(),
});

export type CreateSearchSessionInput = z.infer<typeof createSearchSessionInput>;

export const recordQueryResultsInput = z.object({
  sessionId: z.string().uuid(),
  queryId: z.string().uuid(),
  status: z.enum(searchQueryStatusEnum.enumValues).optional(),
  results: z
    .array(
      z.object({
        url: z.string().url("Result URL must be a valid URL"),
        title: z.string().optional(),
        snippet: z.string().optional(),
        rank: z.number().int().min(0).optional(),
        reasoning: z.string().optional(),
        matchVerdict: z.enum(matchVerdictEnum.enumValues).optional(),
        metadata: metadataSchema,
        rawData: z.unknown().optional(),
      }),
    )
    .default([]),
});

export type RecordQueryResultsInput = z.infer<typeof recordQueryResultsInput>;

export const upsertResultEvaluationInput = z.object({
  resultId: z.string().uuid(),
  criterionId: z.string().uuid(),
  status: z.enum(matchVerdictEnum.enumValues),
  evidence: z.string().optional(),
  metadata: metadataSchema,
});

export type UpsertResultEvaluationInput = z.infer<
  typeof upsertResultEvaluationInput
>;

export const getSearchSessionInput = z.object({
  sessionId: z.string().uuid(),
});

export type GetSearchSessionInput = z.infer<typeof getSearchSessionInput>;

export const listSearchSessionsInput = z.object({
  status: z.enum(searchSessionStatusEnum.enumValues).optional(),
  limit: z.number().int().min(1).max(100).default(20),
});

export type ListSearchSessionsInput = z.infer<typeof listSearchSessionsInput>;

export const updateSearchSessionStatusInput = z.object({
  sessionId: z.string().uuid(),
  status: z.enum(searchSessionStatusEnum.enumValues),
});

export type UpdateSearchSessionStatusInput = z.infer<
  typeof updateSearchSessionStatusInput
>;
