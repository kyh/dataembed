import { openapi } from "@orpc/openapi";
import type { OpenAPIOperationObject } from "@orpc/openapi";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, getColumns, inArray, isNull } from "drizzle-orm";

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

const requireSessionCookie = (current: OpenAPIOperationObject): OpenAPIOperationObject => ({
  ...current,
  security: [{ sessionCookie: [] }],
});

export const searchRouter = {
  addCriterion: publicProcedure
    .meta(
      openapi({
        description:
          "Adds a yes/no criterion every result is verified against, with cited evidence. Start a run afterwards to evaluate it.",
        summary: "Add a criterion",
      }),
    )
    .input(addCriterionInput)
    .handler(async ({ context, input }) => {
      const userId = getSessionUserId(context.session);
      await assertSessionAccess(context.db, input.sessionId, userId);

      const { inserted } = await insertCriteria(
        context.db,
        input.sessionId,
        [{ description: input.description, label: input.label }],
        { cap: getCaps(userId !== null).maxCriteria, onLimit: "strict" },
      );

      const [criterion] = inserted;
      if (!criterion) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Failed to add criterion" });
      }

      return { criterion };
    }),

  addEnrichment: publicProcedure
    .meta(
      openapi({
        description:
          "Adds a column the agent extracts from each result's page, typed as text, url, number or date. Start a run afterwards to fill it.",
        summary: "Add an enrichment column",
      }),
    )
    .input(addEnrichmentInput)
    .handler(async ({ context, input }) => {
      const userId = getSessionUserId(context.session);
      await assertSessionAccess(context.db, input.sessionId, userId);

      const { inserted } = await insertEnrichments(
        context.db,
        input.sessionId,
        [{ description: input.description, format: input.format, label: input.label }],
        { cap: getCaps(userId !== null).maxEnrichments, onLimit: "strict" },
      );

      const [enrichment] = inserted;
      if (!enrichment) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Failed to add enrichment" });
      }

      return { enrichment };
    }),

  cancelRun: publicProcedure
    .meta(
      openapi({
        description: "Stops the webset's in-progress run. Rows found so far are kept.",
        summary: "Cancel a run",
      }),
    )
    .input(sessionIdInput)
    .handler(async ({ context, input }) => {
      await assertSessionAccess(context.db, input.sessionId, getSessionUserId(context.session));

      await abortRun(context.db, input.sessionId);

      return { ok: true };
    }),

  claimSessions: protectedProcedure
    .meta(
      openapi({
        description:
          "Assigns anonymous websets (by id) to the signed-in user. Requires a session cookie.",
        spec: requireSessionCookie,
        summary: "Claim anonymous websets",
      }),
    )
    .input(claimSessionsInput)
    .handler(async ({ context, input }) => {
      const claimed = await context.db
        .update(searchSessions)
        .set({ userId: context.session.user.id })
        .where(and(inArray(searchSessions.id, input.sessionIds), isNull(searchSessions.userId)))
        .returning({ id: searchSessions.id });

      return { claimed: claimed.length };
    }),

  createSession: publicProcedure
    .meta(
      openapi({
        description:
          "Creates a webset from a plain-English query. Anonymous callers are rate limited per IP; the returned id is the capability to read it. Call startRun next.",
        summary: "Create a webset",
      }),
    )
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
          category: input.category,
          metadata,
          normalizedQuery: input.originalQuery.trim(),
          notes: input.notes,
          originalQuery: input.originalQuery,
          userId,
        })
        .returning();

      if (!session) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Failed to create search session",
        });
      }

      return { session };
    }),

  deleteSession: publicProcedure
    .meta(
      openapi({
        description: "Permanently deletes a webset and its results.",
        summary: "Delete a webset",
      }),
    )
    .input(sessionIdInput)
    .handler(async ({ context, input }) => {
      await assertSessionAccess(context.db, input.sessionId, getSessionUserId(context.session));

      await context.db.delete(searchSessions).where(eq(searchSessions.id, input.sessionId));

      return { deleted: true };
    }),

  getSession: publicProcedure
    .meta(
      openapi({
        description:
          "Returns a webset with its criteria, enrichment columns, result rows, verdicts and cited evidence. Poll this while runAlive is true.",
        summary: "Get a webset",
      }),
    )
    .input(sessionIdInput)
    .handler(async ({ context, input }) => {
      const session = assertRowAccess(
        await loadSessionWithRelations(context.db, input.sessionId),
        getSessionUserId(context.session),
      );

      return { session: { ...session, runAlive: isRunAlive(session) } };
    }),

  listSessions: protectedProcedure
    .meta(
      openapi({
        description: "Lists the signed-in user's websets, newest first. Requires a session cookie.",
        spec: requireSessionCookie,
        summary: "List your websets",
      }),
    )
    .input(listSearchSessionsInput)
    .handler(async ({ context, input }) => {
      const sessions = await context.db
        .select({
          ...getColumns(searchSessions),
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

  renameSession: publicProcedure
    .meta(
      openapi({
        description: "Sets a webset's display title.",
        summary: "Rename a webset",
      }),
    )
    .input(renameSessionInput)
    .handler(async ({ context, input }) => {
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

  startRun: publicProcedure
    .meta(
      openapi({
        description:
          "Starts the agent that searches the web, verifies each result against the criteria and fills enrichment columns. Returns 409 CONFLICT when a run is already in progress.",
        summary: "Start a run",
      }),
    )
    .input(sessionIdInput)
    .handler(async ({ context, input }) => {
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
      } catch (error) {
        // Roll back the lease. A webset that had already completed (e.g. resume
        // from add-column) is restored to its finished state rather than
        // downgraded to failed when the agent service is briefly unreachable.
        await (session.status === "completed"
          ? context.db
              .update(searchSessions)
              .set({
                eveSessionId: session.eveSessionId,
                lastRunAt: session.lastRunAt,
                status: "completed",
              })
              .where(eq(searchSessions.id, session.id))
          : markRunFailed(context.db, session.id));
        throw error;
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
};
