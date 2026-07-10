import { defineTool } from "eve/tools";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";
import { getCaps } from "@repo/api/search/search-limits";
import { isRunAlive } from "@repo/api/search/search-state";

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

    // Zombie-run guard: a stale run waking up must not steal the binding
    // from a live run. Rebind only when the lease is dead or unset.
    if (row.eveSessionId !== null && row.eveSessionId !== ctx.session.id && isRunAlive(row)) {
      throw new Error(
        `Another run owns webset ${websetId}. Stop working on this webset and end your session.`,
      );
    }

    // Cancel guard: startRun flips a wanted run to "processing" before the
    // agent starts, so a webset that is not processing when a foreign session
    // reaches get_webset was canceled or already finished. Refuse to rebind —
    // otherwise a Stop click (which clears eveSessionId) would let the still
    // running agent resurrect the run.
    if (row.status !== "processing" && row.eveSessionId !== ctx.session.id) {
      throw new Error(
        `The run for webset ${websetId} was canceled or has already finished. Stop working on it and end your session.`,
      );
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
