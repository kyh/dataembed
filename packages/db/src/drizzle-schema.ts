/**
 * Application schema
 */
import { relations, sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./drizzle-schema-auth";

export const searchSessionStatusEnum = pgEnum("search_session_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const searchQueryStatusEnum = pgEnum("search_query_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const searchResultStatusEnum = pgEnum("search_result_status", [
  "pending",
  "verifying",
  "completed",
  "failed",
]);

export const matchVerdictEnum = pgEnum("match_verdict", [
  "unknown",
  "match",
  "partial",
  "no_match",
  "needs_review",
]);

export const searchEnrichmentFormatEnum = pgEnum("search_enrichment_format", [
  "text",
  "url",
  "number",
  "date",
]);

export type SearchSessionStatus = (typeof searchSessionStatusEnum.enumValues)[number];
export type SearchQueryStatus = (typeof searchQueryStatusEnum.enumValues)[number];
export type SearchResultStatus = (typeof searchResultStatusEnum.enumValues)[number];
export type MatchVerdict = (typeof matchVerdictEnum.enumValues)[number];
export type SearchEnrichmentFormat = (typeof searchEnrichmentFormatEnum.enumValues)[number];

/** Set only on anonymous sessions; the anon rate-limit index queries it via `->> 'ipHash'`. */
export type SearchSessionMetadata = { ipHash?: string };
export type SearchQueryMetadata = Record<string, never>;
/** UI accent color assigned when the criterion is created. */
export type SearchCriterionMetadata = { color?: string };
/** UI accent color assigned when the enrichment is created. */
export type SearchEnrichmentMetadata = { color?: string };
/** verifyAttempts caps re-verification of rows that keep failing. */
export type SearchResultMetadata = { verifyAttempts?: number };
export type SearchResultEvaluationMetadata = Record<string, never>;
export type SearchResultEnrichmentValueMetadata = Record<string, never>;

export const searchSessions = pgTable(
  "search_sessions",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** User-provided display name; UI falls back to originalQuery when null. */
    title: text("title"),
    originalQuery: text("original_query").notNull(),
    normalizedQuery: text("normalized_query"),
    category: text("category"),
    notes: text("notes"),
    status: searchSessionStatusEnum("status").default("pending").notNull(),
    eveSessionId: text("eve_session_id"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<SearchSessionMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    // listSessions: filter by owner, newest first.
    userCreatedIdx: index("search_sessions_user_created_idx").on(table.userId, table.createdAt),
    // Anonymous create rate limit: recent sessions by hashed IP.
    anonIpIdx: index("search_sessions_anon_ip_idx")
      .on(sql`(${table.metadata} ->> 'ipHash')`, table.createdAt)
      .where(sql`${table.userId} is null`),
  }),
);

export const searchQueries = pgTable(
  "search_queries",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    reasoning: text("reasoning"),
    status: searchQueryStatusEnum("status").default("pending").notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    metadata: jsonb("metadata").$type<SearchQueryMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }),
  },
  (table) => ({
    sessionIdx: index("search_queries_session_idx").on(table.sessionId),
  }),
);

export const searchCriteria = pgTable(
  "search_criteria",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    description: text("description"),
    orderIndex: integer("order_index").default(0).notNull(),
    metadata: jsonb("metadata").$type<SearchCriterionMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    uniqueLabelPerSession: uniqueIndex("search_criteria_session_label_idx").on(
      table.sessionId,
      table.label,
    ),
  }),
);

export const searchEnrichments = pgTable(
  "search_enrichments",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    description: text("description"),
    format: searchEnrichmentFormatEnum("format").default("text").notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    metadata: jsonb("metadata").$type<SearchEnrichmentMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    uniqueLabelPerSession: uniqueIndex("search_enrichments_session_label_idx").on(
      table.sessionId,
      table.label,
    ),
  }),
);

export const searchResults = pgTable(
  "search_results",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    title: text("title"),
    snippet: text("snippet"),
    rank: integer("rank"),
    status: searchResultStatusEnum("status").default("pending").notNull(),
    matchVerdict: matchVerdictEnum("match_verdict").default("unknown").notNull(),
    pageContent: text("page_content"),
    contentFetchedAt: timestamp("content_fetched_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<SearchResultMetadata>().default({}).notNull(),
    rawData: jsonb("raw_data").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    sessionIdx: index("search_results_session_idx").on(table.sessionId),
    uniqueUrlPerSession: uniqueIndex("search_results_session_url_idx").on(
      table.sessionId,
      table.normalizedUrl,
    ),
  }),
);

export const searchResultSources = pgTable(
  "search_result_sources",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
    queryId: uuid("query_id")
      .notNull()
      .references(() => searchQueries.id, { onDelete: "cascade" }),
    /** Search provider that surfaced this result (exa, parallel, firecrawl, gateway). */
    provider: text("provider"),
    /** Rank within that provider's result list for the query. */
    rank: integer("rank"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    uniqueSource: uniqueIndex("search_result_sources_unique_idx").on(
      table.resultId,
      table.queryId,
      table.provider,
    ),
    // Cascade path: deleting a query scans sources by queryId.
    queryIdx: index("search_result_sources_query_idx").on(table.queryId),
  }),
);

export const searchResultEvaluations = pgTable(
  "search_result_evaluations",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
    criterionId: uuid("criterion_id")
      .notNull()
      .references(() => searchCriteria.id, { onDelete: "cascade" }),
    status: matchVerdictEnum("status").default("unknown").notNull(),
    evidence: text("evidence"),
    metadata: jsonb("metadata").$type<SearchResultEvaluationMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    uniqueEvaluation: uniqueIndex("search_result_evaluations_unique_idx").on(
      table.resultId,
      table.criterionId,
    ),
    // Cascade path: deleting a criterion scans evaluations by criterionId.
    criterionIdx: index("search_result_evaluations_criterion_idx").on(table.criterionId),
  }),
);

export const searchResultEnrichmentValues = pgTable(
  "search_result_enrichment_values",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
    enrichmentId: uuid("enrichment_id")
      .notNull()
      .references(() => searchEnrichments.id, { onDelete: "cascade" }),
    value: text("value"),
    metadata: jsonb("metadata").$type<SearchResultEnrichmentValueMetadata>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    uniqueValue: uniqueIndex("search_result_enrichment_values_unique_idx").on(
      table.resultId,
      table.enrichmentId,
    ),
    // Cascade path: deleting an enrichment scans values by enrichmentId.
    enrichmentIdx: index("search_result_enrichment_values_enrichment_idx").on(table.enrichmentId),
  }),
);

export const searchSessionRelations = relations(searchSessions, ({ many, one }) => ({
  user: one(user, {
    fields: [searchSessions.userId],
    references: [user.id],
  }),
  queries: many(searchQueries),
  criteria: many(searchCriteria),
  enrichments: many(searchEnrichments),
  results: many(searchResults),
}));

export const searchQueryRelations = relations(searchQueries, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchQueries.sessionId],
    references: [searchSessions.id],
  }),
  sources: many(searchResultSources),
}));

export const searchCriteriaRelations = relations(searchCriteria, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchCriteria.sessionId],
    references: [searchSessions.id],
  }),
  evaluations: many(searchResultEvaluations),
}));

export const searchEnrichmentRelations = relations(searchEnrichments, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchEnrichments.sessionId],
    references: [searchSessions.id],
  }),
  values: many(searchResultEnrichmentValues),
}));

export const searchResultRelations = relations(searchResults, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchResults.sessionId],
    references: [searchSessions.id],
  }),
  sources: many(searchResultSources),
  evaluations: many(searchResultEvaluations),
  enrichmentValues: many(searchResultEnrichmentValues),
}));

export const searchResultSourceRelations = relations(searchResultSources, ({ one }) => ({
  result: one(searchResults, {
    fields: [searchResultSources.resultId],
    references: [searchResults.id],
  }),
  query: one(searchQueries, {
    fields: [searchResultSources.queryId],
    references: [searchQueries.id],
  }),
}));

export const searchResultEvaluationRelations = relations(searchResultEvaluations, ({ one }) => ({
  result: one(searchResults, {
    fields: [searchResultEvaluations.resultId],
    references: [searchResults.id],
  }),
  criterion: one(searchCriteria, {
    fields: [searchResultEvaluations.criterionId],
    references: [searchCriteria.id],
  }),
}));

export const searchResultEnrichmentValueRelations = relations(
  searchResultEnrichmentValues,
  ({ one }) => ({
    result: one(searchResults, {
      fields: [searchResultEnrichmentValues.resultId],
      references: [searchResults.id],
    }),
    enrichment: one(searchEnrichments, {
      fields: [searchResultEnrichmentValues.enrichmentId],
      references: [searchEnrichments.id],
    }),
  }),
);
