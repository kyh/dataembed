import {
  searchCriteria,
  searchQueries,
  searchResultEvaluations,
  searchResults,
  searchSessions,
} from "@repo/db/drizzle-schema";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";

import type { TRPCContext } from "../trpc";
import type { Db } from "@repo/db/drizzle-client";
import type { SearchQueryStatus } from "@repo/db/drizzle-schema";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import {
  createSearchSessionInput,
  getSearchSessionInput,
  listSearchSessionsInput,
  recordQueryResultsInput,
  updateSearchSessionStatusInput,
  upsertResultEvaluationInput,
} from "./search-schema";
import {
  generateCriteriaFromPrompt,
  generateSubqueries,
  normalizeUrl,
} from "./search-utils";

const DEFAULT_SESSION_STATUS =
  "pending" satisfies (typeof searchSessions.$inferSelect)["status"];

const getSessionUserId = (session: TRPCContext["session"]) =>
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  session?.user?.id ?? null;

const assertQueryBelongsToSession = async (
  db: Db,
  queryId: string,
  sessionId: string,
) => {
  const queryRecord = await db.query.searchQueries.findFirst({
    where: and(
      eq(searchQueries.id, queryId),
      eq(searchQueries.sessionId, sessionId),
    ),
  });

  if (!queryRecord) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Search query not found for the given session",
    });
  }

  return queryRecord;
};

const assertCriterionBelongsToSession = async (
  db: Db,
  criterionId: string,
  sessionId: string,
) => {
  const criterionRecord = await db.query.searchCriteria.findFirst({
    where: and(
      eq(searchCriteria.id, criterionId),
      eq(searchCriteria.sessionId, sessionId),
    ),
  });

  if (!criterionRecord) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Search criterion not found for the given session",
    });
  }

  return criterionRecord;
};

const mapSubqueryInput = (subqueries: unknown[]) =>
  subqueries.map((item, index) => {
    if (typeof item === "string") {
      return {
        query: item,
        order: index,
        metadata: {},
        reasoning: undefined,
      };
    }

    const { query, order, metadata, reasoning } = item as {
      query: string;
      order?: number;
      metadata?: Record<string, unknown>;
      reasoning?: string;
    };

    return {
      query,
      order: order ?? index,
      metadata: metadata ?? {},
      reasoning,
    };
  });

export const searchRouter = createTRPCRouter({
  createSession: publicProcedure
    .input(createSearchSessionInput)
    .mutation(async ({ ctx, input }) => {
      const now = new Date();
      const normalizedQuery =
        input.normalizedQuery ?? input.originalQuery.trim();
      const sessionUserId = getSessionUserId(ctx.session);
      const subqueries = input.subqueries
        ? mapSubqueryInput(input.subqueries)
        : generateSubqueries(normalizedQuery).map((item, index) => ({
            query: item.query,
            reasoning: item.reasoning,
            order: index,
            metadata: {},
          }));

      // Generate criteria from prompt if not provided and category is set
      const generatedCriteria =
        !input.criteria && input.category
          ? generateCriteriaFromPrompt(normalizedQuery, input.category)
          : null;

      const criteria =
        input.criteria?.map((criterion, index) => ({
          label: criterion.label,
          description: criterion.description,
          orderIndex: criterion.order ?? index,
          metadata: criterion.metadata,
        })) ??
        generatedCriteria?.map((criterion, index) => ({
          label: criterion.label,
          description: criterion.description,
          orderIndex: index,
          metadata: { color: criterion.color },
        }));

      const inserted = await ctx.db.transaction(async (tx) => {
        const [session] = await tx
          .insert(searchSessions)
          .values({
            userId: sessionUserId,
            originalQuery: input.originalQuery,
            normalizedQuery,
            notes: input.notes,
            status: input.status ?? DEFAULT_SESSION_STATUS,
            metadata: input.metadata,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        if (!session) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Failed to create search session",
          });
        }

        const queryRecords = subqueries.length
          ? await tx
              .insert(searchQueries)
              .values(
                subqueries.map((subquery) => ({
                  sessionId: session.id,
                  query: subquery.query,
                  reasoning: subquery.reasoning,
                  orderIndex: subquery.order,
                  metadata: subquery.metadata,
                  createdAt: now,
                  updatedAt: now,
                })),
              )
              .returning()
          : [];

        const criteriaRecords = criteria?.length
          ? await tx
              .insert(searchCriteria)
              .values(
                criteria.map((criterion) => ({
                  sessionId: session.id,
                  label: criterion.label,
                  description: criterion.description,
                  orderIndex: criterion.orderIndex,
                  metadata: criterion.metadata,
                  createdAt: now,
                  updatedAt: now,
                })),
              )
              .returning()
          : [];

        return {
          session,
          queries: queryRecords,
          criteria: criteriaRecords,
        };
      });

      return inserted;
    }),
  recordResults: publicProcedure
    .input(recordQueryResultsInput)
    .mutation(async ({ ctx, input }) => {
      const queryRecord = await assertQueryBelongsToSession(
        ctx.db,
        input.queryId,
        input.sessionId,
      );

      if (input.results.length === 0 && !input.status) {
        return { results: [] };
      }

      const now = new Date();

      let insertedResults: (typeof searchResults.$inferSelect)[] = [];

      if (input.results.length > 0) {
        insertedResults = await ctx.db
          .insert(searchResults)
          .values(
            input.results.map((result, index) => ({
              queryId: queryRecord.id,
              url: result.url,
              normalizedUrl: normalizeUrl(result.url),
              title: result.title,
              snippet: result.snippet,
              rank: result.rank ?? index + 1,
              matchVerdict: result.matchVerdict ?? "unknown",
              metadata: result.metadata,
              rawData: result.rawData,
              createdAt: now,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [searchResults.queryId, searchResults.url],
            set: {
              normalizedUrl: sql`excluded.normalized_url`,
              title: sql`excluded.title`,
              snippet: sql`excluded.snippet`,
              rank: sql`excluded.rank`,
              matchVerdict: sql`excluded.match_verdict`,
              metadata: sql`excluded.metadata`,
              rawData: sql`excluded.raw_data`,
              updatedAt: now,
            },
          })
          .returning();
      }

      const updatePayload: Partial<typeof searchQueries.$inferInsert> = {
        updatedAt: now,
      };

      if (input.status) {
        updatePayload.status = input.status;
      } else if (queryRecord.status === "pending") {
        updatePayload.status = "processing" as SearchQueryStatus;
      }

      if (input.results.length > 0) {
        updatePayload.executedAt = now;
      }

      await ctx.db
        .update(searchQueries)
        .set(updatePayload)
        .where(eq(searchQueries.id, queryRecord.id));

      return {
        results: insertedResults,
      };
    }),
  upsertEvaluation: publicProcedure
    .input(upsertResultEvaluationInput)
    .mutation(async ({ ctx, input }) => {
      const resultRecord = await ctx.db.query.searchResults.findFirst({
        where: eq(searchResults.id, input.resultId),
        with: {
          query: true,
        },
      });

      if (!resultRecord) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Search result not found",
        });
      }

      await assertCriterionBelongsToSession(
        ctx.db,
        input.criterionId,
        resultRecord.query.sessionId,
      );

      const now = new Date();

      const [evaluation] = await ctx.db
        .insert(searchResultEvaluations)
        .values({
          resultId: input.resultId,
          criterionId: input.criterionId,
          status: input.status,
          evidence: input.evidence,
          metadata: input.metadata,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            searchResultEvaluations.resultId,
            searchResultEvaluations.criterionId,
          ],
          set: {
            status: sql`excluded.status`,
            evidence: sql`excluded.evidence`,
            metadata: sql`excluded.metadata`,
            updatedAt: now,
          },
        })
        .returning();

      return { evaluation };
    }),
  getSession: publicProcedure
    .input(getSearchSessionInput)
    .query(async ({ ctx, input }) => {
      const session = await ctx.db.query.searchSessions.findFirst({
        where: eq(searchSessions.id, input.sessionId),
        with: {
          criteria: {
            orderBy: (criteria, { asc: orderAsc }) => [
              orderAsc(criteria.orderIndex),
            ],
          },
          queries: {
            orderBy: (queries, { asc: orderAsc }) => [
              orderAsc(queries.orderIndex),
            ],
            with: {
              results: {
                orderBy: (results, { asc: orderAsc }) => [
                  orderAsc(results.rank),
                ],
                with: {
                  evaluations: {
                    with: {
                      criterion: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!session) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Search session not found",
        });
      }

      return { session };
    }),
  listSessions: protectedProcedure
    .input(listSearchSessionsInput)
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const sessions = await ctx.db.query.searchSessions.findMany({
        where: (sessions, { eq: eqFn, and: andFn }) => {
          const filters = [eqFn(sessions.userId, userId)];
          if (input.status) {
            filters.push(eqFn(sessions.status, input.status));
          }
          return andFn(...filters);
        },
        orderBy: (sessions, { desc }) => [desc(sessions.createdAt)],
        limit: input.limit,
      });

      return { sessions };
    }),
  updateSessionStatus: publicProcedure
    .input(updateSearchSessionStatusInput)
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(searchSessions)
        .set({
          status: input.status,
          updatedAt: new Date(),
        })
        .where(eq(searchSessions.id, input.sessionId))
        .returning();

      if (!updated) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Search session not found",
        });
      }

      return { session: updated };
    }),
});
