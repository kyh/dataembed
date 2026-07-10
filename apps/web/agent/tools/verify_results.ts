import { defineTool } from "eve/tools";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import type { MatchVerdict } from "@repo/db/drizzle-schema";
import { db } from "@repo/db/drizzle-client";
import {
  searchQueries,
  searchResultEnrichmentValues,
  searchResultEvaluations,
  searchResults,
  searchSessions,
} from "@repo/db/drizzle-schema";
import { mapWithConcurrency } from "@repo/api/search/pipeline/concurrency";
import { fetchPageContent } from "@repo/api/search/pipeline/page-content";
import { verifyAndExtract } from "@repo/api/search/pipeline/verify";

import { isRunCancelled, requireBoundWebset, touchWebset } from "../lib/webset";

const VERIFY_CONCURRENCY = 4;
const BATCH_SIZE = 8;
// Cap re-verification of a row that keeps throwing (e.g. gateway outage) so a
// run with persistently failing candidates still converges instead of looping
// forever. Transient failures within the cap still retry across batches.
const MAX_VERIFY_ATTEMPTS = 3;

const verifyAttemptsOf = (metadata: Record<string, unknown>): number => {
  const attempts = metadata.verifyAttempts;
  return typeof attempts === "number" ? attempts : 0;
};

const overallVerdict = (verdicts: MatchVerdict[]): MatchVerdict => {
  if (verdicts.length === 0) return "unknown";
  if (verdicts.some((verdict) => verdict === "no_match")) return "no_match";
  if (verdicts.every((verdict) => verdict === "match")) return "match";
  if (verdicts.every((verdict) => verdict === "needs_review")) return "needs_review";
  return "partial";
};

export default defineTool({
  description:
    "Verify stored candidate results against the criteria and extract enrichment values. Processes a batch per call — keep calling until remaining is 0. Finalizes the webset when done.",
  inputSchema: z.object({
    websetId: z.string().uuid(),
  }),
  async execute({ websetId }, ctx) {
    const webset = await requireBoundWebset(db, websetId, ctx.session.id);

    const [criteria, enrichments, results, queryCount] = await Promise.all([
      db.query.searchCriteria.findMany({
        where: (table) => eq(table.sessionId, websetId),
        orderBy: (table, { asc }) => [asc(table.orderIndex)],
      }),
      db.query.searchEnrichments.findMany({
        where: (table) => eq(table.sessionId, websetId),
        orderBy: (table, { asc }) => [asc(table.orderIndex)],
      }),
      db.query.searchResults.findMany({
        // "failed" is included so transient fetch/LLM failures re-verify on
        // the next call — verification is idempotent upserts.
        where: and(
          eq(searchResults.sessionId, websetId),
          inArray(searchResults.status, ["pending", "verifying", "completed", "failed"]),
        ),
        // pageContent (≤15k chars/row) is fetched per batch item below, not
        // for the whole incompleteness scan.
        columns: { pageContent: false, rawData: false },
        with: { evaluations: true, enrichmentValues: true },
        orderBy: (table, { asc }) => [asc(table.createdAt)],
      }),
      db.$count(searchQueries, eq(searchQueries.sessionId, websetId)),
    ]);

    if (criteria.length === 0 && queryCount === 0) {
      throw new Error(
        "This webset has no plan yet — call save_plan to define queries and criteria before verifying results.",
      );
    }

    const incomplete = results.filter((result) => {
      // Give up on a row that has burned its retry budget so it stops
      // occupying the batch — this is what lets `remaining` reach 0 when some
      // candidates fail every time.
      if (verifyAttemptsOf(result.metadata) >= MAX_VERIFY_ATTEMPTS) return false;
      const evaluated = new Set(result.evaluations.map((evaluation) => evaluation.criterionId));
      const valued = new Set(result.enrichmentValues.map((value) => value.enrichmentId));
      return (
        criteria.some((criterion) => !evaluated.has(criterion.id)) ||
        enrichments.some((enrichment) => !valued.has(enrichment.id))
      );
    });

    const batch = incomplete.slice(0, BATCH_SIZE);

    const outcomes = await mapWithConcurrency(batch, VERIFY_CONCURRENCY, async (result) => {
      // Skip the page fetch + verification LLM call (the run's main cost) if the
      // run was cancelled or deleted mid-batch. Placed before the try so a
      // cancelled candidate does not heartbeat the lease.
      if (await isRunCancelled(db, websetId, ctx.session.id)) {
        return { url: result.url, status: "cancelled" };
      }

      try {
        await db
          .update(searchResults)
          .set({ status: "verifying" })
          .where(eq(searchResults.id, result.id));

        const stored = await db.query.searchResults.findFirst({
          where: eq(searchResults.id, result.id),
          columns: { pageContent: true },
        });
        let pageContent = stored?.pageContent ?? null;
        if (!pageContent) {
          pageContent = await fetchPageContent(result.url);
          if (pageContent) {
            await db
              .update(searchResults)
              .set({ pageContent, contentFetchedAt: new Date() })
              .where(eq(searchResults.id, result.id));
          }
        }

        const evaluated = new Set(result.evaluations.map((evaluation) => evaluation.criterionId));
        const valued = new Set(result.enrichmentValues.map((value) => value.enrichmentId));
        const missingCriteria = criteria.filter((criterion) => !evaluated.has(criterion.id));
        const missingEnrichments = enrichments.filter((enrichment) => !valued.has(enrichment.id));

        const outcome = await verifyAndExtract(
          { url: result.url, title: result.title },
          pageContent,
          missingCriteria.map((criterion) => ({
            id: criterion.id,
            label: criterion.label,
            description: criterion.description,
          })),
          missingEnrichments.map((enrichment) => ({
            id: enrichment.id,
            label: enrichment.label,
            description: enrichment.description,
            format: enrichment.format,
          })),
          webset.originalQuery,
        );

        // Missing criteria are disjoint from existing evaluations, so the
        // overall verdict is computable in memory — no re-query needed.
        const allVerdicts = [
          ...result.evaluations.map((evaluation) => evaluation.status),
          ...outcome.verdicts.map((verdict) => verdict.verdict),
        ];

        await db.transaction(async (tx) => {
          if (outcome.verdicts.length > 0) {
            await tx
              .insert(searchResultEvaluations)
              .values(
                outcome.verdicts.map((verdict) => ({
                  resultId: result.id,
                  criterionId: verdict.criterionId,
                  status: verdict.verdict,
                  evidence: verdict.evidence,
                })),
              )
              .onConflictDoUpdate({
                target: [searchResultEvaluations.resultId, searchResultEvaluations.criterionId],
                set: {
                  status: sql`excluded.status`,
                  evidence: sql`excluded.evidence`,
                  updatedAt: new Date(),
                },
              });
          }
          if (outcome.values.length > 0) {
            await tx
              .insert(searchResultEnrichmentValues)
              .values(
                outcome.values.map((value) => ({
                  resultId: result.id,
                  enrichmentId: value.enrichmentId,
                  value: value.value,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  searchResultEnrichmentValues.resultId,
                  searchResultEnrichmentValues.enrichmentId,
                ],
                set: { value: sql`excluded.value`, updatedAt: new Date() },
              });
          }

          await tx
            .update(searchResults)
            .set({
              status: "completed",
              matchVerdict: overallVerdict(allVerdicts),
            })
            .where(eq(searchResults.id, result.id));
        });

        return { url: result.url, status: "completed" };
      } catch (error) {
        await db
          .update(searchResults)
          .set({
            status: "failed",
            metadata: {
              ...result.metadata,
              verifyAttempts: verifyAttemptsOf(result.metadata) + 1,
            },
          })
          .where(eq(searchResults.id, result.id));
        const message = error instanceof Error ? error.message : "unknown error";
        return { url: result.url, status: "failed", error: message };
      } finally {
        // Per-candidate heartbeat — a batch (page fetch + LLM call per
        // candidate) can outlive the run lease between batch-end touches.
        await touchWebset(db, websetId);
      }
    });

    if (batch.length > 0) {
      await touchWebset(db, websetId);
    }

    // Stop immediately if the run was cancelled or deleted mid-batch instead of
    // reporting remaining work and inviting another verify pass.
    if (await isRunCancelled(db, websetId, ctx.session.id)) {
      throw new Error(
        `The run for webset ${websetId} was cancelled or deleted. Stop working on it and end your session.`,
      );
    }

    const remaining = incomplete.length - batch.length;

    if (remaining === 0) {
      const [failedQueries, allQueries, completedResults] = await Promise.all([
        db.$count(
          searchQueries,
          and(eq(searchQueries.sessionId, websetId), eq(searchQueries.status, "failed")),
        ),
        db.$count(searchQueries, eq(searchQueries.sessionId, websetId)),
        db.$count(
          searchResults,
          and(eq(searchResults.sessionId, websetId), eq(searchResults.status, "completed")),
        ),
      ]);

      const failed = completedResults === 0 && failedQueries === allQueries;
      // Only finalize while we still hold the lease. If the run was canceled
      // mid-batch (status flipped to "failed"), this no-ops instead of
      // resurrecting the webset as completed.
      await db
        .update(searchSessions)
        .set({ status: failed ? "failed" : "completed", lastRunAt: new Date() })
        .where(and(eq(searchSessions.id, websetId), eq(searchSessions.status, "processing")));

      return {
        verified: outcomes,
        remaining: 0,
        finalized: true,
        websetStatus: failed ? "failed" : "completed",
        matchedResults: completedResults,
      };
    }

    return { verified: outcomes, remaining, finalized: false };
  },
});
