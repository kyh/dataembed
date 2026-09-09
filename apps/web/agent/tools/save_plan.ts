import { defineTool } from "eve/tools";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchQueries } from "@repo/db/drizzle-schema";
import { getCaps } from "@repo/api/search/search-limits";
import { insertCriteria, insertEnrichments } from "@repo/api/search/search-state";

import { requireBoundWebset } from "../lib/webset";

export default defineTool({
  description:
    "Persist the research plan for the webset: search queries, verification criteria, and enrichment columns. Call exactly once, and only when get_webset reported hasPlan: false.",
  async execute({ websetId, queries, criteria, enrichments }, ctx) {
    const webset = await requireBoundWebset(db, websetId, ctx.session.id);

    const existing = await db.query.searchQueries.findFirst({
      where: eq(searchQueries.sessionId, websetId),
    });
    if (existing) {
      return {
        reason: "A plan already exists for this webset. Continue with run_searches.",
        saved: false,
      };
    }

    const caps = getCaps(webset.userId !== null);
    const cappedQueries = queries.slice(0, caps.maxQueries);

    const { savedCriteria, savedEnrichments } = await db.transaction(async (tx) => {
      await tx.insert(searchQueries).values(
        cappedQueries.map((query, index) => ({
          orderIndex: index,
          query: query.query,
          reasoning: query.reasoning,
          sessionId: websetId,
        })),
      );
      const insertedCriteria = await insertCriteria(tx, websetId, criteria, {
        cap: caps.maxCriteria,
        onLimit: "truncate",
      });
      const insertedEnrichments = await insertEnrichments(tx, websetId, enrichments, {
        cap: caps.maxEnrichments,
        onLimit: "truncate",
      });
      return { savedCriteria: insertedCriteria, savedEnrichments: insertedEnrichments };
    });

    return {
      criteria: savedCriteria.inserted.length,
      dropped: {
        criteria: savedCriteria.dropped,
        enrichments: savedEnrichments.dropped,
        queries: queries.length - cappedQueries.length,
      },
      enrichments: savedEnrichments.inserted.length,
      queries: cappedQueries.length,
      saved: true,
    };
  },
  inputSchema: z.object({
    criteria: z
      .array(
        z.object({
          description: z
            .string()
            .min(1)
            .describe("The objectively checkable yes/no statement about a candidate"),
          label: z.string().min(1).max(80).describe("Short column label, e.g. 'HQ in Europe'"),
        }),
      )
      .min(1),
    enrichments: z
      .array(
        z.object({
          description: z.string().min(1).describe("What to extract"),
          format: z.enum(["text", "url", "number", "date"]),
          label: z.string().min(1).max(80).describe("Column label; first must be 'Name'"),
        }),
      )
      .min(1),
    queries: z
      .array(
        z.object({
          query: z.string().min(3),
          reasoning: z.string().optional().describe("Why this query covers part of the request"),
        }),
      )
      .min(1),
    websetId: z.uuid(),
  }),
});
