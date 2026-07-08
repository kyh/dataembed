import { defineTool } from "eve/tools";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";
import { getCaps } from "@repo/api/search/search-limits";

export default defineTool({
  description:
    "Load the webset you were asked to build: the user's request, caps, the plan so far, and progress. Call this first — it binds the webset to your session.",
  inputSchema: z.object({
    websetId: z.string().uuid().describe("The webset id from your task message"),
  }),
  async execute({ websetId }, ctx) {
    const row = await db.query.searchSessions.findFirst({
      where: eq(searchSessions.id, websetId),
      with: {
        queries: { orderBy: (queries, { asc }) => [asc(queries.orderIndex)] },
        criteria: { orderBy: (criteria, { asc }) => [asc(criteria.orderIndex)] },
        enrichments: { orderBy: (enrichments, { asc }) => [asc(enrichments.orderIndex)] },
        results: { columns: { id: true, status: true } },
      },
    });

    if (!row) {
      throw new Error(`Webset ${websetId} does not exist. Check the id in your task message.`);
    }

    await db
      .update(searchSessions)
      .set({ eveSessionId: ctx.session.id, lastRunAt: new Date() })
      .where(eq(searchSessions.id, websetId));

    const caps = getCaps(row.userId !== null);

    return {
      websetId: row.id,
      request: row.originalQuery,
      category: row.category,
      notes: row.notes,
      caps,
      hasPlan: row.queries.length > 0,
      plan: {
        queries: row.queries.map((query) => ({
          id: query.id,
          query: query.query,
          status: query.status,
        })),
        criteria: row.criteria.map((criterion) => ({
          id: criterion.id,
          label: criterion.label,
          description: criterion.description,
        })),
        enrichments: row.enrichments.map((enrichment) => ({
          id: enrichment.id,
          label: enrichment.label,
          description: enrichment.description,
          format: enrichment.format,
        })),
      },
      progress: {
        results: row.results.length,
        verified: row.results.filter((result) => result.status === "completed").length,
      },
    };
  },
});
