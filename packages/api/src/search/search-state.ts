import { TRPCError } from "@trpc/server";
import { and, eq, isNull, lt, ne, or } from "drizzle-orm";

import type { Db } from "@repo/db/drizzle-client";
import type { SearchEnrichmentFormat } from "@repo/db/drizzle-schema";
import { searchCriteria, searchEnrichments, searchSessions } from "@repo/db/drizzle-schema";

import { criterionColor } from "./search-utils";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbConn = Db | Tx;

/**
 * A run is considered alive while the session is processing and the agent's
 * heartbeat (lastRunAt, refreshed by touchWebset) is within the lease. This
 * is the single definition — the router uses it to reject concurrent runs
 * and getSession exposes it as `runAlive` for the client.
 */
export const RUN_LEASE_MS = 60_000;

export const isRunAlive = (
  session: { status: string; lastRunAt: Date | null },
  now = Date.now(),
): boolean =>
  session.status === "processing" &&
  session.lastRunAt !== null &&
  now - session.lastRunAt.getTime() < RUN_LEASE_MS;

/**
 * Atomically acquire the run lease: flip the session to processing in a
 * single conditional UPDATE (no check-then-act gap) — succeeds only when no
 * live run holds the lease per isRunAlive. Returns the updated row, or
 * undefined when another run is already in progress.
 */
export const acquireRunLease = async (conn: DbConn, sessionId: string) => {
  const [updated] = await conn
    .update(searchSessions)
    .set({ status: "processing", lastRunAt: new Date() })
    .where(
      and(
        eq(searchSessions.id, sessionId),
        or(
          ne(searchSessions.status, "processing"),
          isNull(searchSessions.lastRunAt),
          lt(searchSessions.lastRunAt, new Date(Date.now() - RUN_LEASE_MS)),
        ),
      ),
    )
    .returning();

  return updated;
};

/**
 * Mark a run failed and clear its lease. Used to roll back an acquired lease
 * when kicking off the agent throws.
 */
export const markRunFailed = async (conn: DbConn, sessionId: string) => {
  await conn
    .update(searchSessions)
    .set({ status: "failed", eveSessionId: null, lastRunAt: null })
    .where(eq(searchSessions.id, sessionId));
};

/**
 * Cancel a run only while it is actually processing. Guarding on status keeps
 * a stale Stop click (or a duplicate cancel) from downgrading an already
 * completed webset to failed.
 */
export const abortRun = async (conn: DbConn, sessionId: string) => {
  await conn
    .update(searchSessions)
    .set({ status: "failed", eveSessionId: null, lastRunAt: null })
    .where(and(eq(searchSessions.id, sessionId), eq(searchSessions.status, "processing")));
};

/**
 * Session graph shared by the results UI and exports. Result columns are
 * restricted to what those consumers render — pageContent/rawData/snippet
 * stay out of the (polled) payload.
 */
export const loadSessionWithRelations = (conn: DbConn, sessionId: string) =>
  conn.query.searchSessions.findFirst({
    where: eq(searchSessions.id, sessionId),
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
        columns: {
          id: true,
          url: true,
          title: true,
          status: true,
          matchVerdict: true,
          rank: true,
          createdAt: true,
        },
        with: {
          evaluations: true,
          enrichmentValues: true,
        },
      },
    },
  });

export type ColumnDraft = { label: string; description?: string };
export type EnrichmentDraft = ColumnDraft & { format?: SearchEnrichmentFormat };

type InsertMode = {
  cap: number;
  /** "strict" throws on cap overflow / duplicate label; "truncate" drops silently. */
  onLimit: "strict" | "truncate";
};

/**
 * Filter drafts against existing labels (and each other), enforce the cap,
 * and compute contiguous orderIndex/color. Shared by the tRPC add mutations
 * (strict) and the agent's save_plan tool (truncate) so the two paths cannot
 * drift on validation or ordering semantics.
 */
const prepareDrafts = <T extends ColumnDraft>(
  drafts: T[],
  existing: { label: string }[],
  { cap, onLimit }: InsertMode,
  noun: string,
): T[] => {
  const labels = new Set(existing.map((item) => item.label));
  const fresh: T[] = [];

  for (const draft of drafts) {
    if (labels.has(draft.label)) {
      if (onLimit === "strict") {
        throw new TRPCError({
          code: "CONFLICT",
          message: `A ${noun} with this label exists`,
        });
      }
      continue;
    }
    labels.add(draft.label);
    fresh.push(draft);
  }

  const slots = Math.max(0, cap - existing.length);
  if (fresh.length > slots && onLimit === "strict") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Sessions are limited to ${cap} ${noun}s`,
    });
  }

  return fresh.slice(0, slots);
};

export const insertCriteria = async (
  conn: DbConn,
  sessionId: string,
  drafts: ColumnDraft[],
  mode: InsertMode,
) => {
  const existing = await conn.query.searchCriteria.findMany({
    where: eq(searchCriteria.sessionId, sessionId),
    columns: { label: true },
  });

  const kept = prepareDrafts(drafts, existing, mode, "criterion");
  if (kept.length === 0) return { inserted: [], dropped: drafts.length };

  const inserted = await conn
    .insert(searchCriteria)
    .values(
      kept.map((draft, index) => ({
        sessionId,
        label: draft.label,
        description: draft.description,
        orderIndex: existing.length + index,
        metadata: { color: criterionColor(existing.length + index) },
      })),
    )
    .returning();

  return { inserted, dropped: drafts.length - kept.length };
};

export const insertEnrichments = async (
  conn: DbConn,
  sessionId: string,
  drafts: EnrichmentDraft[],
  mode: InsertMode,
) => {
  const existing = await conn.query.searchEnrichments.findMany({
    where: eq(searchEnrichments.sessionId, sessionId),
    columns: { label: true },
  });

  const kept = prepareDrafts(drafts, existing, mode, "enrichment");
  if (kept.length === 0) return { inserted: [], dropped: drafts.length };

  const inserted = await conn
    .insert(searchEnrichments)
    .values(
      kept.map((draft, index) => ({
        sessionId,
        label: draft.label,
        description: draft.description,
        format: draft.format ?? "text",
        orderIndex: existing.length + index,
        metadata: { color: criterionColor(existing.length + index) },
      })),
    )
    .returning();

  return { inserted, dropped: drafts.length - kept.length };
};
