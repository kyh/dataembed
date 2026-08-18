import { defineTool } from "eve/tools";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchQueries, searchResults, searchResultSources } from "@repo/db/drizzle-schema";
import { mapWithConcurrency } from "@repo/api/search/pipeline/concurrency";
import { searchAllProviders } from "@repo/api/search/providers/index";
import { getCaps } from "@repo/api/search/search-limits";

import { isRunCancelled, requireBoundWebset, touchWebset } from "../lib/webset";

const QUERY_CONCURRENCY = 2;

export default defineTool({
  description:
    "Execute all pending search queries against every configured web search provider (semantic, agent-ranked, keyword+scrape, search-grounded), merge the ranked lists, and store deduplicated candidate results. Call once after the plan exists.",
  inputSchema: z.object({
    websetId: z.uuid(),
  }),
  async execute({ websetId }, ctx) {
    const webset = await requireBoundWebset(db, websetId, ctx.session.id);
    const caps = getCaps(webset.userId !== null);

    const queries = await db.query.searchQueries.findMany({
      where: and(
        eq(searchQueries.sessionId, websetId),
        inArray(searchQueries.status, ["pending", "failed", "processing"]),
      ),
      orderBy: (table, { asc }) => [asc(table.orderIndex)],
    });

    if (queries.length === 0) {
      const total = await db.$count(searchResults, eq(searchResults.sessionId, websetId));
      return {
        executed: [],
        totalResults: total,
        note: "All queries already executed. Continue with verify_results.",
      };
    }

    const countResults = () => db.$count(searchResults, eq(searchResults.sessionId, websetId));

    const outcomes = await mapWithConcurrency(queries, QUERY_CONCURRENCY, async (query) => {
      // Skip the provider fan-out (and its cost) if the run was cancelled or
      // deleted while an earlier query was in flight.
      if (await isRunCancelled(db, websetId, ctx.session.id)) {
        return { query: query.query, status: "cancelled", candidates: 0 };
      }

      await db
        .update(searchQueries)
        .set({ status: "processing" })
        .where(eq(searchQueries.id, query.id));

      try {
        if ((await countResults()) >= caps.maxResults) {
          await db
            .update(searchQueries)
            .set({ status: "completed", executedAt: new Date() })
            .where(eq(searchQueries.id, query.id));
          return { query: query.query, status: "skipped_capacity", candidates: 0 };
        }

        // Fan the query out across every configured provider; candidates
        // come back deduplicated and RRF-ranked (cross-provider agreement
        // outranks any single provider's top hit).
        const { candidates, failures } = await searchAllProviders(query.query, {
          limit: Math.min(10, caps.maxResults),
          signal: ctx.abortSignal,
        });

        if (candidates.length === 0 && failures.length > 0) {
          throw new Error(
            `All providers failed: ${failures
              .map(({ provider, error }) => `${provider}: ${error}`)
              .join("; ")}`,
          );
        }

        const slots = caps.maxResults - (await countResults());
        const kept = candidates.slice(0, Math.max(0, slots));

        let stored = 0;
        if (kept.length > 0) {
          const inserted = await db
            .insert(searchResults)
            .values(
              kept.map((candidate, rank) => ({
                sessionId: websetId,
                url: candidate.url,
                normalizedUrl: candidate.normalizedUrl,
                title: candidate.title,
                rank,
                pageContent: candidate.content,
                contentFetchedAt: candidate.content ? new Date() : null,
              })),
            )
            .onConflictDoUpdate({
              target: [searchResults.sessionId, searchResults.normalizedUrl],
              set: {
                title: sql`coalesce(${searchResults.title}, excluded.title)`,
                pageContent: sql`coalesce(${searchResults.pageContent}, excluded.page_content)`,
                updatedAt: new Date(),
              },
            })
            .returning({ id: searchResults.id });

          if (inserted.length > 0) {
            await db
              .insert(searchResultSources)
              .values(
                inserted.flatMap((result, index) =>
                  (kept[index]?.sources ?? []).map((source) => ({
                    resultId: result.id,
                    queryId: query.id,
                    provider: source.provider,
                    rank: source.rank,
                  })),
                ),
              )
              .onConflictDoNothing();
          }
          stored = inserted.length;
        }

        await db
          .update(searchQueries)
          .set({ status: "completed", executedAt: new Date() })
          .where(eq(searchQueries.id, query.id));
        await touchWebset(db, websetId);

        if (failures.length > 0) {
          return {
            query: query.query,
            status: "completed",
            candidates: stored,
            providerFailures: failures.map(({ provider, error }) => `${provider}: ${error}`),
          };
        }
        return {
          query: query.query,
          status: "completed",
          candidates: stored,
        };
      } catch (error) {
        await db
          .update(searchQueries)
          .set({ status: "failed" })
          .where(eq(searchQueries.id, query.id));
        const message = error instanceof Error ? error.message : "unknown error";
        return { query: query.query, status: "failed", candidates: 0, error: message };
      }
    });

    const totalResults = await countResults();

    return {
      executed: outcomes,
      totalResults,
      capacity: caps.maxResults,
      allFailed: outcomes.every((outcome) => outcome.status === "failed"),
    };
  },
});
