/**
 * Application schema
 */
import { relations } from "drizzle-orm";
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

export const matchVerdictEnum = pgEnum("match_verdict", [
  "unknown",
  "match",
  "partial",
  "no_match",
  "needs_review",
]);

export type SearchSessionStatus =
  (typeof searchSessionStatusEnum.enumValues)[number];
export type SearchQueryStatus =
  (typeof searchQueryStatusEnum.enumValues)[number];
export type MatchVerdict = (typeof matchVerdictEnum.enumValues)[number];

export const waitlist = pgTable("waitlist", {
  id: uuid("id").defaultRandom().notNull().primaryKey(),
  userId: text("user_id").references(() => user.id),
  source: text("source"),
  email: text("email"),
});

export const searchSessions = pgTable("search_sessions", {
  id: uuid("id").defaultRandom().notNull().primaryKey(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  originalQuery: text("original_query").notNull(),
  normalizedQuery: text("normalized_query"),
  notes: text("notes"),
  status: searchSessionStatusEnum("status").default("pending").notNull(),
  metadata: jsonb("metadata")
    .$type<Record<string, unknown>>()
    .default({})
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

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
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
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
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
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

export const searchResults = pgTable(
  "search_results",
  {
    id: uuid("id").defaultRandom().notNull().primaryKey(),
    queryId: uuid("query_id")
      .notNull()
      .references(() => searchQueries.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    normalizedUrl: text("normalized_url"),
    title: text("title"),
    snippet: text("snippet"),
    rank: integer("rank"),
    matchVerdict: matchVerdictEnum("match_verdict")
      .default("unknown")
      .notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    rawData: jsonb("raw_data").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => ({
    queryIdx: index("search_results_query_idx").on(table.queryId),
    uniqueUrlPerQuery: uniqueIndex("search_results_query_url_idx").on(
      table.queryId,
      table.url,
    ),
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
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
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
  }),
);

export const waitlistRelations = relations(waitlist, ({ one }) => ({
  user: one(user, {
    fields: [waitlist.userId],
    references: [user.id],
  }),
}));

export const searchSessionRelations = relations(
  searchSessions,
  ({ many, one }) => ({
    user: one(user, {
      fields: [searchSessions.userId],
      references: [user.id],
    }),
    queries: many(searchQueries),
    criteria: many(searchCriteria),
  }),
);

export const searchQueryRelations = relations(
  searchQueries,
  ({ many, one }) => ({
    session: one(searchSessions, {
      fields: [searchQueries.sessionId],
      references: [searchSessions.id],
    }),
    results: many(searchResults),
  }),
);

export const searchCriteriaRelations = relations(
  searchCriteria,
  ({ many, one }) => ({
    session: one(searchSessions, {
      fields: [searchCriteria.sessionId],
      references: [searchSessions.id],
    }),
    evaluations: many(searchResultEvaluations),
  }),
);

export const searchResultRelations = relations(
  searchResults,
  ({ many, one }) => ({
    query: one(searchQueries, {
      fields: [searchResults.queryId],
      references: [searchQueries.id],
    }),
    evaluations: many(searchResultEvaluations),
  }),
);

export const searchResultEvaluationRelations = relations(
  searchResultEvaluations,
  ({ one }) => ({
    result: one(searchResults, {
      fields: [searchResultEvaluations.resultId],
      references: [searchResults.id],
    }),
    criterion: one(searchCriteria, {
      fields: [searchResultEvaluations.criterionId],
      references: [searchCriteria.id],
    }),
  }),
);
