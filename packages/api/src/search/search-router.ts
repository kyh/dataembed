import { TRPCError } from "@trpc/server";
import { and, desc, eq, getTableColumns, inArray, isNull } from "drizzle-orm";

import type { SearchSessionMetadata } from "@repo/db/drizzle-schema";
import { searchResults, searchSessions } from "@repo/db/drizzle-schema";

import type { TRPCContext } from "../trpc";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { resolveEveOrigin, startEveRun } from "./eve-run";
import { assertRowAccess, assertSessionAccess } from "./search-access";
import { getCaps, hashClientIp, isAnonymousCreateAllowed } from "./search-limits";
import {
  addCriterionInput,
  addEnrichmentInput,
  claimSessionsInput,
  createSearchSessionInput,
  listSearchSessionsInput,
  renameSessionInput,
  sessionIdInput,
} from "./search-schema";
import {
  abortRun,
  acquireRunLease,
  insertCriteria,
  insertEnrichments,
  isRunAlive,
  loadSessionWithRelations,
  markRunFailed,
} from "./search-state";

const getSessionUserId = (session: TRPCContext["session"]) => session?.user?.id ?? null;

const getClientIp = (headers: Headers): string =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? headers.get("x-real-ip") ?? "unknown";

export const searchRouter = createTRPCRouter({
  createSession: publicProcedure
    .input(createSearchSessionInput)
    .mutation(async ({ ctx, input }) => {
      const userId = getSessionUserId(ctx.session);
      const metadata: SearchSessionMetadata = {};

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

  startRun: publicProcedure.input(sessionIdInput).mutation(async ({ ctx, input }) => {
    const session = await assertSessionAccess(
      ctx.db,
      input.sessionId,
      getSessionUserId(ctx.session),
    );

    const leased = await acquireRunLease(ctx.db, session.id);
    if (!leased) {
      throw new TRPCError({ code: "CONFLICT", message: "A run is already in progress" });
    }

    let eveSessionId: string;
    try {
      eveSessionId = await startEveRun(resolveEveOrigin(ctx.headers), session.id);
    } catch (err) {
      // Roll back the lease. A webset that had already completed (e.g. resume
      // from add-column) is restored to its finished state rather than
      // downgraded to failed when the agent service is briefly unreachable.
      if (session.status === "completed") {
        await ctx.db
          .update(searchSessions)
          .set({
            status: "completed",
            eveSessionId: session.eveSessionId,
            lastRunAt: session.lastRunAt,
          })
          .where(eq(searchSessions.id, session.id));
      } else {
        await markRunFailed(ctx.db, session.id);
      }
      throw err;
    }

    // Bind the eve session only while we still hold the lease. A cancel that
    // landed during startEveRun leaves status !== "processing", so this
    // no-ops and the freshly-started run self-terminates on its first
    // get_webset (which refuses to bind a non-processing webset).
    const [updated] = await ctx.db
      .update(searchSessions)
      .set({ eveSessionId })
      .where(and(eq(searchSessions.id, session.id), eq(searchSessions.status, "processing")))
      .returning();

    return { session: updated ?? leased };
  }),

  cancelRun: publicProcedure.input(sessionIdInput).mutation(async ({ ctx, input }) => {
    await assertSessionAccess(ctx.db, input.sessionId, getSessionUserId(ctx.session));

    await abortRun(ctx.db, input.sessionId);

    return { ok: true };
  }),

  renameSession: publicProcedure.input(renameSessionInput).mutation(async ({ ctx, input }) => {
    await assertSessionAccess(ctx.db, input.sessionId, getSessionUserId(ctx.session));

    const [updated] = await ctx.db
      .update(searchSessions)
      .set({ title: input.title })
      .where(eq(searchSessions.id, input.sessionId))
      .returning({ id: searchSessions.id, title: searchSessions.title });

    if (!updated) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to rename session",
      });
    }

    return updated;
  }),

  claimSessions: protectedProcedure.input(claimSessionsInput).mutation(async ({ ctx, input }) => {
    const claimed = await ctx.db
      .update(searchSessions)
      .set({ userId: ctx.session.user.id })
      .where(and(inArray(searchSessions.id, input.sessionIds), isNull(searchSessions.userId)))
      .returning({ id: searchSessions.id });

    return { claimed: claimed.length };
  }),

  getSession: publicProcedure.input(sessionIdInput).query(async ({ ctx, input }) => {
    const session = assertRowAccess(
      await loadSessionWithRelations(ctx.db, input.sessionId),
      getSessionUserId(ctx.session),
    );

    return { session: { ...session, runAlive: isRunAlive(session) } };
  }),

  addCriterion: publicProcedure.input(addCriterionInput).mutation(async ({ ctx, input }) => {
    const userId = getSessionUserId(ctx.session);
    await assertSessionAccess(ctx.db, input.sessionId, userId);

    const { inserted } = await insertCriteria(
      ctx.db,
      input.sessionId,
      [{ label: input.label, description: input.description }],
      { cap: getCaps(userId !== null).maxCriteria, onLimit: "strict" },
    );

    const criterion = inserted[0];
    if (!criterion) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to add criterion",
      });
    }

    return { criterion };
  }),

  addEnrichment: publicProcedure.input(addEnrichmentInput).mutation(async ({ ctx, input }) => {
    const userId = getSessionUserId(ctx.session);
    await assertSessionAccess(ctx.db, input.sessionId, userId);

    const { inserted } = await insertEnrichments(
      ctx.db,
      input.sessionId,
      [{ label: input.label, description: input.description, format: input.format }],
      { cap: getCaps(userId !== null).maxEnrichments, onLimit: "strict" },
    );

    const enrichment = inserted[0];
    if (!enrichment) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to add enrichment",
      });
    }

    return { enrichment };
  }),

  deleteSession: publicProcedure.input(sessionIdInput).mutation(async ({ ctx, input }) => {
    await assertSessionAccess(ctx.db, input.sessionId, getSessionUserId(ctx.session));

    await ctx.db.delete(searchSessions).where(eq(searchSessions.id, input.sessionId));

    return { deleted: true };
  }),

  listSessions: protectedProcedure.input(listSearchSessionsInput).query(async ({ ctx, input }) => {
    const sessions = await ctx.db
      .select({
        ...getTableColumns(searchSessions),
        resultCount: ctx.db.$count(searchResults, eq(searchResults.sessionId, searchSessions.id)),
      })
      .from(searchSessions)
      .where(eq(searchSessions.userId, ctx.session.user.id))
      .orderBy(desc(searchSessions.createdAt))
      .limit(input.limit);

    return { sessions };
  }),
});
