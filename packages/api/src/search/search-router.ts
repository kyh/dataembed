import { TRPCError } from "@trpc/server";
import { desc, eq, getTableColumns } from "drizzle-orm";

import { searchResults, searchSessions } from "@repo/db/drizzle-schema";

import type { TRPCContext } from "../trpc";
import { createTRPCRouter, protectedProcedure, publicProcedure } from "../trpc";
import { resolveEveOrigin, startEveRun } from "./eve-run";
import { assertRowAccess, assertSessionAccess } from "./search-access";
import { getCaps, hashClientIp, isAnonymousCreateAllowed } from "./search-limits";
import {
  addCriterionInput,
  addEnrichmentInput,
  createSearchSessionInput,
  listSearchSessionsInput,
  sessionIdInput,
} from "./search-schema";
import {
  insertCriteria,
  insertEnrichments,
  isRunAlive,
  loadSessionWithRelations,
} from "./search-state";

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

  startRun: publicProcedure.input(sessionIdInput).mutation(async ({ ctx, input }) => {
    const session = await assertSessionAccess(
      ctx.db,
      input.sessionId,
      getSessionUserId(ctx.session),
    );

    if (isRunAlive(session)) {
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

    return { criterion: inserted[0] };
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

    return { enrichment: inserted[0] };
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
