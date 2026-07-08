import { defineTool } from "eve/tools";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@repo/db/drizzle-client";
import { searchCriteria, searchEnrichments, searchQueries } from "@repo/db/drizzle-schema";
import { getCaps } from "@repo/api/search/search-limits";
import { criterionColor } from "@repo/api/search/search-utils";

import { requireBoundWebset } from "../lib/webset";

export default defineTool({
  description:
    "Persist the research plan for the webset: search queries, verification criteria, and enrichment columns. Call exactly once, and only when get_webset reported hasPlan: false.",
  inputSchema: z.object({
    websetId: z.string().uuid(),
    queries: z
      .array(
        z.object({
          query: z.string().min(3),
          reasoning: z.string().optional().describe("Why this query covers part of the request"),
        }),
      )
      .min(1),
    criteria: z
      .array(
        z.object({
          label: z.string().min(1).max(80).describe("Short column label, e.g. 'HQ in Europe'"),
          description: z
            .string()
            .min(1)
            .describe("The objectively checkable yes/no statement about a candidate"),
        }),
      )
      .min(1),
    enrichments: z
      .array(
        z.object({
          label: z.string().min(1).max(80).describe("Column label; first must be 'Name'"),
          description: z.string().min(1).describe("What to extract"),
          format: z.enum(["text", "url", "number", "date"]),
        }),
      )
      .min(1),
  }),
  async execute({ websetId, queries, criteria, enrichments }, ctx) {
    const webset = await requireBoundWebset(db, websetId, ctx.session.id);

    const existing = await db.query.searchQueries.findFirst({
      where: eq(searchQueries.sessionId, websetId),
    });
    if (existing) {
      return {
        saved: false,
        reason: "A plan already exists for this webset. Continue with run_searches.",
      };
    }

    const caps = getCaps(webset.userId !== null);
    const cappedQueries = queries.slice(0, caps.maxQueries);
    const cappedCriteria = criteria.slice(0, caps.maxCriteria);
    const cappedEnrichments = enrichments.slice(0, caps.maxEnrichments);

    await db.transaction(async (tx) => {
      await tx.insert(searchQueries).values(
        cappedQueries.map((query, index) => ({
          sessionId: websetId,
          query: query.query,
          reasoning: query.reasoning,
          orderIndex: index,
        })),
      );
      await tx.insert(searchCriteria).values(
        cappedCriteria.map((criterion, index) => ({
          sessionId: websetId,
          label: criterion.label,
          description: criterion.description,
          orderIndex: index,
          metadata: { color: criterionColor(index) },
        })),
      );
      await tx.insert(searchEnrichments).values(
        cappedEnrichments.map((enrichment, index) => ({
          sessionId: websetId,
          label: enrichment.label,
          description: enrichment.description,
          format: enrichment.format,
          orderIndex: index,
          metadata: { color: criterionColor(index) },
        })),
      );
    });

    return {
      saved: true,
      queries: cappedQueries.length,
      criteria: cappedCriteria.length,
      enrichments: cappedEnrichments.length,
      dropped: {
        queries: queries.length - cappedQueries.length,
        criteria: criteria.length - cappedCriteria.length,
        enrichments: enrichments.length - cappedEnrichments.length,
      },
    };
  },
});
