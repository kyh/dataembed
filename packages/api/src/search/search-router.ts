import { ORPCError } from "@orpc/server";
import { and, desc, eq, getTableColumns, inArray, isNull } from "drizzle-orm";

import type { SearchSessionMetadata } from "@repo/db/drizzle-schema";
import { searchResults, searchSessions } from "@repo/db/drizzle-schema";

import type { ORPCContext } from "../orpc";
import { protectedProcedure, publicProcedure } from "../orpc";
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

const getSessionUserId = (session: ORPCContext["session"]) => session?.user?.id ?? null;

const getClientIp = (headers: Headers): string =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? headers.get("x-real-ip") ?? "unknown";

export const searchRouter = {
  createSession: publicProcedure
    .input(createSearchSessionInput)
    .handler(async ({ context, input }) => {
      const userId = getSessionUserId(context.session);
      const metadata: SearchSessionMetadata = {};

      if (!userId) {
        const ipHash = hashClientIp(getClientIp(context.headers));
        const allowed = await isAnonymousCreateAllowed(context.db, ipHash);
        if (!allowed) {
          throw new ORPCError("TOO_MANY_REQUESTS", {
            message: "Anonymous session limit reached — sign in to create more websets",
          });
        }
        metadata.ipHash = ipHash;
      }

      const [session] = await context.db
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
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Failed to create search session",
        });
      }

      return { session };
    }),

  startRun: publicProcedure.input(sessionIdInput).handler(async ({ context, input }) => {
    const session = await assertSessionAccess(
      context.db,
      input.sessionId,
      getSessionUserId(context.session),
    );

    const leased = await acquireRunLease(context.db, session.id);
    if (!leased) {
      throw new ORPCError("CONFLICT", { message: "A run is already in progress" });
    }

    let eveSessionId: string;
    try {
      eveSessionId = await startEveRun(resolveEveOrigin(context.headers), session.id);
    } catch (err) {
      // Roll back the lease. A webset that had already completed (e.g. resume
      // from add-column) is restored to its finished state rather than
      // downgraded to failed when the agent service is briefly unreachable.
      if (session.status === "completed") {
        await context.db
          .update(searchSessions)
          .set({
            status: "completed",
            eveSessionId: session.eveSessionId,
            lastRunAt: session.lastRunAt,
          })
          .where(eq(searchSessions.id, session.id));
      } else {
        await markRunFailed(context.db, session.id);
      }
      throw err;
    }

    // Bind the eve session only while we still hold the lease. A cancel that
    // landed during startEveRun leaves status !== "processing", so this
    // no-ops and the freshly-started run self-terminates on its first
    // get_webset (which refuses to bind a non-processing webset).
    const [updated] = await context.db
      .update(searchSessions)
      .set({ eveSessionId })
      .where(and(eq(searchSessions.id, session.id), eq(searchSessions.status, "processing")))
      .returning();

    return { session: updated ?? leased };
  }),

  cancelRun: publicProcedure.input(sessionIdInput).handler(async ({ context, input }) => {
    await assertSessionAccess(context.db, input.sessionId, getSessionUserId(context.session));

    await abortRun(context.db, input.sessionId);

    return { ok: true };
  }),

  renameSession: publicProcedure.input(renameSessionInput).handler(async ({ context, input }) => {
    await assertSessionAccess(context.db, input.sessionId, getSessionUserId(context.session));

    const [updated] = await context.db
      .update(searchSessions)
      .set({ title: input.title })
      .where(eq(searchSessions.id, input.sessionId))
      .returning({ id: searchSessions.id, title: searchSessions.title });

    if (!updated) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Failed to rename session" });
    }

    return updated;
  }),

  claimSessions: protectedProcedure
    .input(claimSessionsInput)
    .handler(async ({ context, input }) => {
      const claimed = await context.db
        .update(searchSessions)
        .set({ userId: context.session.user.id })
        .where(and(inArray(searchSessions.id, input.sessionIds), isNull(searchSessions.userId)))
        .returning({ id: searchSessions.id });

      return { claimed: claimed.length };
    }),

  getSession: publicProcedure.input(sessionIdInput).handler(async ({ context, input }) => {
    const session = assertRowAccess(
      await loadSessionWithRelations(context.db, input.sessionId),
      getSessionUserId(context.session),
    );

    return { session: { ...session, runAlive: isRunAlive(session) } };
  }),

  addCriterion: publicProcedure.input(addCriterionInput).handler(async ({ context, input }) => {
    const userId = getSessionUserId(context.session);
    await assertSessionAccess(context.db, input.sessionId, userId);

    const { inserted } = await insertCriteria(
      context.db,
      input.sessionId,
      [{ label: input.label, description: input.description }],
      { cap: getCaps(userId !== null).maxCriteria, onLimit: "strict" },
    );

    const criterion = inserted[0];
    if (!criterion) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Failed to add criterion" });
    }

    return { criterion };
  }),

  addEnrichment: publicProcedure.input(addEnrichmentInput).handler(async ({ context, input }) => {
    const userId = getSessionUserId(context.session);
    await assertSessionAccess(context.db, input.sessionId, userId);

    const { inserted } = await insertEnrichments(
      context.db,
      input.sessionId,
      [{ label: input.label, description: input.description, format: input.format }],
      { cap: getCaps(userId !== null).maxEnrichments, onLimit: "strict" },
    );

    const enrichment = inserted[0];
    if (!enrichment) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Failed to add enrichment" });
    }

    return { enrichment };
  }),

  deleteSession: publicProcedure.input(sessionIdInput).handler(async ({ context, input }) => {
    await assertSessionAccess(context.db, input.sessionId, getSessionUserId(context.session));

    await context.db.delete(searchSessions).where(eq(searchSessions.id, input.sessionId));

    return { deleted: true };
  }),

  listSessions: protectedProcedure
    .input(listSearchSessionsInput)
    .handler(async ({ context, input }) => {
      const sessions = await context.db
        .select({
          ...getTableColumns(searchSessions),
          resultCount: context.db.$count(
            searchResults,
            eq(searchResults.sessionId, searchSessions.id),
          ),
        })
        .from(searchSessions)
        .where(eq(searchSessions.userId, context.session.user.id))
        .orderBy(desc(searchSessions.createdAt))
        .limit(input.limit);

      return { sessions };
    }),
};
