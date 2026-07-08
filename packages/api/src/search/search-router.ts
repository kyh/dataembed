import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";

import { searchCriteria, searchEnrichments, searchSessions } from "@repo/db/drizzle-schema";

import type { TRPCContext } from "../trpc";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { resolveEveOrigin, startEveRun } from "./eve-run";
import { assertSessionAccess } from "./search-access";
import { getCaps, hashClientIp, isAnonymousCreateAllowed } from "./search-limits";
import {
  addCriterionInput,
  addEnrichmentInput,
  createSearchSessionInput,
  deleteSessionInput,
  getSearchSessionInput,
  listSearchSessionsInput,
  startRunInput,
} from "./search-schema";
import { criterionColor } from "./search-utils";

const RUN_LEASE_MS = 60_000;

const getSessionUserId = (session: TRPCContext["session"]) => session?.user?.id ?? null;

const getClientIp = (headers: Headers): string =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? headers.get("x-real-ip") ?? "unknown";

export const searchRouter = createTRPCRouter({
  createSession: publicProcedure
    .input(createSearchSessionInput)
    .mutation(async ({ ctx, input }) => {
      const userId = getSessionUserId(ctx.session);
      const metadata: Record<string, unknown> = {};

      if (!userId) {
        const ipHash = hashClientIp(getClientIp(ctx.headers));
        const allowed = await isAnonymousCreateAllowed(ctx.db, ipHash);
        if (!allowed) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Anonymous session limit reached — sign in to create more websets",
          });
        }
        metadata.ipHash = ipHash;
      }

      const [session] = await ctx.db
        .insert(searchSessions)
        .values({
          userId,
          originalQuery: input.originalQuery,
          normalizedQuery: input.originalQuery.trim(),
          category: input.category,
          notes: input.notes,
          metadata,
        })
        .returning();

      if (!session) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create search session",
        });
      }

      return { session };
    }),

  startRun: publicProcedure.input(startRunInput).mutation(async ({ ctx, input }) => {
    const session = await assertSessionAccess(
      ctx.db,
      input.sessionId,
      getSessionUserId(ctx.session),
    );

    const now = Date.now();
    if (
      session.status === "processing" &&
      session.lastRunAt &&
      now - session.lastRunAt.getTime() < RUN_LEASE_MS
    ) {
      throw new TRPCError({ code: "CONFLICT", message: "A run is already in progress" });
    }

    const eveSessionId = await startEveRun(resolveEveOrigin(ctx.headers), session.id);

    const [updated] = await ctx.db
      .update(searchSessions)
      .set({
        eveSessionId,
        status: "processing",
        lastRunAt: new Date(),
      })
      .where(eq(searchSessions.id, session.id))
      .returning();

    return { session: updated ?? session };
  }),

  getSession: publicProcedure.input(getSearchSessionInput).query(async ({ ctx, input }) => {
    await assertSessionAccess(ctx.db, input.sessionId, getSessionUserId(ctx.session));

    const session = await ctx.db.query.searchSessions.findFirst({
      where: eq(searchSessions.id, input.sessionId),
      with: {
        criteria: {
          orderBy: (criteria, { asc }) => [asc(criteria.orderIndex), asc(criteria.createdAt)],
        },
        enrichments: {
          orderBy: (enrichments, { asc }) => [
            asc(enrichments.orderIndex),
            asc(enrichments.createdAt),
          ],
        },
        queries: {
          orderBy: (queries, { asc }) => [asc(queries.orderIndex)],
        },
        results: {
          orderBy: (results, { asc }) => [asc(results.createdAt)],
          with: {
            evaluations: true,
            enrichmentValues: true,
            sources: true,
          },
        },
      },
    });

    if (!session) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Search session not found" });
    }

    return { session };
  }),

  addCriterion: publicProcedure.input(addCriterionInput).mutation(async ({ ctx, input }) => {
    const userId = getSessionUserId(ctx.session);
    await assertSessionAccess(ctx.db, input.sessionId, userId);

    const existing = await ctx.db.query.searchCriteria.findMany({
      where: eq(searchCriteria.sessionId, input.sessionId),
    });

    const caps = getCaps(userId !== null);
    if (existing.length >= caps.maxCriteria) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Sessions are limited to ${caps.maxCriteria} criteria`,
      });
    }

    if (existing.some((criterion) => criterion.label === input.label)) {
      throw new TRPCError({ code: "CONFLICT", message: "A criterion with this label exists" });
    }

    const [criterion] = await ctx.db
      .insert(searchCriteria)
      .values({
        sessionId: input.sessionId,
        label: input.label,
        description: input.description,
        orderIndex: existing.length,
        metadata: { color: criterionColor(existing.length) },
      })
      .returning();

    return { criterion };
  }),

  addEnrichment: publicProcedure.input(addEnrichmentInput).mutation(async ({ ctx, input }) => {
    const userId = getSessionUserId(ctx.session);
    await assertSessionAccess(ctx.db, input.sessionId, userId);

    const existing = await ctx.db.query.searchEnrichments.findMany({
      where: eq(searchEnrichments.sessionId, input.sessionId),
    });

    const caps = getCaps(userId !== null);
    if (existing.length >= caps.maxEnrichments) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Sessions are limited to ${caps.maxEnrichments} enrichments`,
      });
    }

    if (existing.some((enrichment) => enrichment.label === input.label)) {
      throw new TRPCError({ code: "CONFLICT", message: "An enrichment with this label exists" });
    }

    const [enrichment] = await ctx.db
      .insert(searchEnrichments)
      .values({
        sessionId: input.sessionId,
        label: input.label,
        description: input.description,
        format: input.format,
        orderIndex: existing.length,
        metadata: { color: criterionColor(existing.length) },
      })
      .returning();

    return { enrichment };
  }),

  deleteSession: publicProcedure.input(deleteSessionInput).mutation(async ({ ctx, input }) => {
    await assertSessionAccess(ctx.db, input.sessionId, getSessionUserId(ctx.session));

    await ctx.db.delete(searchSessions).where(eq(searchSessions.id, input.sessionId));

    return { deleted: true };
  }),

  listSessions: protectedProcedure.input(listSearchSessionsInput).query(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const sessions = await ctx.db.query.searchSessions.findMany({
      where: input.status
        ? and(eq(searchSessions.userId, userId), eq(searchSessions.status, input.status))
        : eq(searchSessions.userId, userId),
      orderBy: (sessions, { desc }) => [desc(sessions.createdAt)],
      limit: input.limit,
      with: {
        results: { columns: { id: true } },
      },
    });

    return {
      sessions: sessions.map(({ results, ...session }) => ({
        ...session,
        resultCount: results.length,
      })),
    };
  }),
});
