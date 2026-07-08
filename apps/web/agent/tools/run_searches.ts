import { defineTool } from "eve/tools";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchQueries, searchResults, searchResultSources } from "@repo/db/drizzle-schema";
import { mapWithConcurrency } from "@repo/api/search/pipeline/concurrency";
import { getSearchProvider } from "@repo/api/search/providers/index";
import { getCaps } from "@repo/api/search/search-limits";
import { normalizeUrl } from "@repo/api/search/search-utils";

import { requireBoundWebset, touchWebset } from "../lib/webset";

const QUERY_CONCURRENCY = 2;

export default defineTool({
  description:
    "Execute all pending search queries against the web search provider and store deduplicated candidate results. Call once after the plan exists.",
  inputSchema: z.object({
    websetId: z.string().uuid(),
  }),
  async execute({ websetId }, ctx) {
    const webset = await requireBoundWebset(db, websetId, ctx.session.id);
    const caps = getCaps(webset.userId !== null);
    const provider = getSearchProvider();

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

        const candidates = await provider.search(query.query, {
          limit: Math.min(10, caps.maxResults),
          signal: ctx.abortSignal,
        });

        let stored = 0;
        for (const [rank, candidate] of candidates.entries()) {
          if ((await countResults()) >= caps.maxResults) break;

          const [result] = await db
            .insert(searchResults)
            .values({
              sessionId: websetId,
              url: candidate.url,
              normalizedUrl: normalizeUrl(candidate.url),
              title: candidate.title,
              snippet: candidate.snippet,
              rank,
              pageContent: candidate.content,
              contentFetchedAt: candidate.content ? new Date() : null,
            })
            .onConflictDoUpdate({
              target: [searchResults.sessionId, searchResults.normalizedUrl],
              set: {
                title: sql`coalesce(${searchResults.title}, excluded.title)`,
                snippet: sql`coalesce(${searchResults.snippet}, excluded.snippet)`,
                pageContent: sql`coalesce(${searchResults.pageContent}, excluded.page_content)`,
                updatedAt: new Date(),
              },
            })
            .returning({ id: searchResults.id });

          if (result) {
            await db
              .insert(searchResultSources)
              .values({ resultId: result.id, queryId: query.id, rank })
              .onConflictDoNothing();
            stored += 1;
          }
        }

        await db
          .update(searchQueries)
          .set({ status: "completed", executedAt: new Date() })
          .where(eq(searchQueries.id, query.id));
        await touchWebset(db, websetId);

        return { query: query.query, status: "completed", candidates: stored };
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
