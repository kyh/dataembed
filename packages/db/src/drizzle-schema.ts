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
export interface SearchSessionMetadata {
  ipHash?: string;
}
export type SearchQueryMetadata = Record<string, never>;
/** UI accent color assigned when the criterion is created. */
export interface SearchCriterionMetadata {
  color?: string;
}
/** UI accent color assigned when the enrichment is created. */
export interface SearchEnrichmentMetadata {
  color?: string;
}
/** verifyAttempts caps re-verification of rows that keep failing. */
export interface SearchResultMetadata {
  verifyAttempts?: number;
}
export type SearchResultEvaluationMetadata = Record<string, never>;
export type SearchResultEnrichmentValueMetadata = Record<string, never>;

export const searchSessions = pgTable(
  "search_sessions",
  {
    category: text("category"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    eveSessionId: text("eve_session_id"),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<SearchSessionMetadata>().default({}).notNull(),
    normalizedQuery: text("normalized_query"),
    notes: text("notes"),
    originalQuery: text("original_query").notNull(),
    status: searchSessionStatusEnum("status").default("pending").notNull(),
    /** User-provided display name; UI falls back to originalQuery when null. */
    title: text("title"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => ({
    // Anonymous create rate limit: recent sessions by hashed IP.
    anonIpIdx: index("search_sessions_anon_ip_idx")
      .on(sql`(${table.metadata} ->> 'ipHash')`, table.createdAt)
      .where(sql`${table.userId} is null`),
    // listSessions: filter by owner, newest first.
    userCreatedIdx: index("search_sessions_user_created_idx").on(table.userId, table.createdAt),
  }),
);

export const searchQueries = pgTable(
  "search_queries",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    metadata: jsonb("metadata").$type<SearchQueryMetadata>().default({}).notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    query: text("query").notNull(),
    reasoning: text("reasoning"),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    status: searchQueryStatusEnum("status").default("pending").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    sessionIdx: index("search_queries_session_idx").on(table.sessionId),
  }),
);

export const searchCriteria = pgTable(
  "search_criteria",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    description: text("description"),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    label: text("label").notNull(),
    metadata: jsonb("metadata").$type<SearchCriterionMetadata>().default({}).notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    description: text("description"),
    format: searchEnrichmentFormatEnum("format").default("text").notNull(),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    label: text("label").notNull(),
    metadata: jsonb("metadata").$type<SearchEnrichmentMetadata>().default({}).notNull(),
    orderIndex: integer("order_index").default(0).notNull(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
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
    contentFetchedAt: timestamp("content_fetched_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    matchVerdict: matchVerdictEnum("match_verdict").default("unknown").notNull(),
    metadata: jsonb("metadata").$type<SearchResultMetadata>().default({}).notNull(),
    normalizedUrl: text("normalized_url").notNull(),
    pageContent: text("page_content"),
    rank: integer("rank"),
    rawData: jsonb("raw_data").$type<unknown>(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    snippet: text("snippet"),
    status: searchResultStatusEnum("status").default("pending").notNull(),
    title: text("title"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    url: text("url").notNull(),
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    /** Search provider that surfaced this result (exa, parallel, firecrawl, gateway). */
    provider: text("provider"),
    queryId: uuid("query_id")
      .notNull()
      .references(() => searchQueries.id, { onDelete: "cascade" }),
    /** Rank within that provider's result list for the query. */
    rank: integer("rank"),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
  },
  (table) => ({
    // Cascade path: deleting a query scans sources by queryId.
    queryIdx: index("search_result_sources_query_idx").on(table.queryId),
    uniqueSource: uniqueIndex("search_result_sources_unique_idx").on(
      table.resultId,
      table.queryId,
      table.provider,
    ),
  }),
);

export const searchResultEvaluations = pgTable(
  "search_result_evaluations",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    criterionId: uuid("criterion_id")
      .notNull()
      .references(() => searchCriteria.id, { onDelete: "cascade" }),
    evidence: text("evidence"),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    metadata: jsonb("metadata").$type<SearchResultEvaluationMetadata>().default({}).notNull(),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
    status: matchVerdictEnum("status").default("unknown").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    // Cascade path: deleting a criterion scans evaluations by criterionId.
    criterionIdx: index("search_result_evaluations_criterion_idx").on(table.criterionId),
    uniqueEvaluation: uniqueIndex("search_result_evaluations_unique_idx").on(
      table.resultId,
      table.criterionId,
    ),
  }),
);

export const searchResultEnrichmentValues = pgTable(
  "search_result_enrichment_values",
  {
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    enrichmentId: uuid("enrichment_id")
      .notNull()
      .references(() => searchEnrichments.id, { onDelete: "cascade" }),
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    metadata: jsonb("metadata").$type<SearchResultEnrichmentValueMetadata>().default({}).notNull(),
    resultId: uuid("result_id")
      .notNull()
      .references(() => searchResults.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    value: text("value"),
  },
  (table) => ({
    // Cascade path: deleting an enrichment scans values by enrichmentId.
    enrichmentIdx: index("search_result_enrichment_values_enrichment_idx").on(table.enrichmentId),
    uniqueValue: uniqueIndex("search_result_enrichment_values_unique_idx").on(
      table.resultId,
      table.enrichmentId,
    ),
  }),
);

export const searchSessionRelations = relations(searchSessions, ({ many, one }) => ({
  criteria: many(searchCriteria),
  enrichments: many(searchEnrichments),
  queries: many(searchQueries),
  results: many(searchResults),
  user: one(user, {
    fields: [searchSessions.userId],
    references: [user.id],
  }),
}));

export const searchQueryRelations = relations(searchQueries, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchQueries.sessionId],
    references: [searchSessions.id],
  }),
  sources: many(searchResultSources),
}));

export const searchCriteriaRelations = relations(searchCriteria, ({ many, one }) => ({
  evaluations: many(searchResultEvaluations),
  session: one(searchSessions, {
    fields: [searchCriteria.sessionId],
    references: [searchSessions.id],
  }),
}));

export const searchEnrichmentRelations = relations(searchEnrichments, ({ many, one }) => ({
  session: one(searchSessions, {
    fields: [searchEnrichments.sessionId],
    references: [searchSessions.id],
  }),
  values: many(searchResultEnrichmentValues),
}));

export const searchResultRelations = relations(searchResults, ({ many, one }) => ({
  enrichmentValues: many(searchResultEnrichmentValues),
  evaluations: many(searchResultEvaluations),
  session: one(searchSessions, {
    fields: [searchResults.sessionId],
    references: [searchSessions.id],
  }),
  sources: many(searchResultSources),
}));

export const searchResultSourceRelations = relations(searchResultSources, ({ one }) => ({
  query: one(searchQueries, {
    fields: [searchResultSources.queryId],
    references: [searchQueries.id],
  }),
  result: one(searchResults, {
    fields: [searchResultSources.resultId],
    references: [searchResults.id],
  }),
}));

export const searchResultEvaluationRelations = relations(searchResultEvaluations, ({ one }) => ({
  criterion: one(searchCriteria, {
    fields: [searchResultEvaluations.criterionId],
    references: [searchCriteria.id],
  }),
  result: one(searchResults, {
    fields: [searchResultEvaluations.resultId],
    references: [searchResults.id],
  }),
}));

export const searchResultEnrichmentValueRelations = relations(
  searchResultEnrichmentValues,
  ({ one }) => ({
    enrichment: one(searchEnrichments, {
      fields: [searchResultEnrichmentValues.enrichmentId],
      references: [searchEnrichments.id],
    }),
    result: one(searchResults, {
      fields: [searchResultEnrichmentValues.resultId],
      references: [searchResults.id],
    }),
  }),
);
