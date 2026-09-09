import { generateObject } from "ai";
import { z } from "zod";

import type { MatchVerdict } from "@repo/db/drizzle-schema";
import { SEARCH_VERIFICATION_MODEL } from "./models";

export interface VerifyCandidate {
  url: string;
  title: string | null;
}

export interface VerifyCriterion {
  id: string;
  label: string;
  description: string | null;
}

export interface VerifyEnrichment {
  id: string;
  label: string;
  description: string | null;
  format: string;
}

export interface CriterionVerdict {
  criterionId: string;
  verdict: MatchVerdict;
  evidence: string | null;
}

export interface EnrichmentValue {
  enrichmentId: string;
  value: string | null;
}

export interface VerifyOutcome {
  verdicts: CriterionVerdict[];
  values: EnrichmentValue[];
}

const verdictSchema = z.enum(["match", "no_match", "partial", "needs_review"]);

const outputSchema = z.object({
  criteria: z.array(
    z.object({
      evidence: z
        .string()
        .nullable()
        .describe("Short verbatim quote from the page supporting the verdict, or null"),
      id: z.string().describe("The bracketed criterion id, e.g. C1"),
      verdict: verdictSchema,
    }),
  ),
  enrichments: z.array(
    z.object({
      id: z.string().describe("The bracketed enrichment id, e.g. E1"),
      value: z
        .union([z.string(), z.number()])
        .nullable()
        .describe("Extracted value, or null when not found"),
    }),
  ),
});

const normalizeId = (id: string): string => id.replaceAll(/[^a-z0-9]/giu, "").toUpperCase();

const needsReview = (
  criteria: VerifyCriterion[],
  enrichments: VerifyEnrichment[],
  reason: string,
): VerifyOutcome => ({
  values: enrichments.map((enrichment) => ({ enrichmentId: enrichment.id, value: null })),
  verdicts: criteria.map((criterion) => ({
    criterionId: criterion.id,
    evidence: reason,
    verdict: "needs_review",
  })),
});

/**
 * Verify one candidate page against criteria and extract enrichment values
 * in a single structured LLM call. Unavailable content or unmatched labels
 * degrade to needs_review — never to no_match.
 */
export const verifyAndExtract = async (
  candidate: VerifyCandidate,
  pageContent: string | null,
  criteria: VerifyCriterion[],
  enrichments: VerifyEnrichment[],
  originalQuery: string,
): Promise<VerifyOutcome> => {
  if (criteria.length === 0 && enrichments.length === 0) {
    return { values: [], verdicts: [] };
  }

  if (!pageContent) {
    return needsReview(criteria, enrichments, "page content unavailable");
  }

  const criteriaList = criteria
    .map((c, index) => `- [C${index + 1}] ${c.label}${c.description ? `: ${c.description}` : ""}`)
    .join("\n");
  const enrichmentList = enrichments
    .map(
      (e, index) =>
        `- [E${index + 1}] ${e.label} (${e.format})${e.description ? `: ${e.description}` : ""}`,
    )
    .join("\n");

  const { object } = await generateObject({
    model: SEARCH_VERIFICATION_MODEL,
    prompt: [
      "You verify whether the entity described by a web page satisfies criteria, and extract structured data about it.",
      "Rules: only use the provided page content. If the content lacks enough information for a criterion, answer needs_review. For each criterion include a short verbatim evidence quote from the page (or null). For each enrichment return the extracted value or null when not present. Answer every listed item exactly once, referencing it by its bracketed id (e.g. C1, E2).",
      'Important: the page must be about ONE specific entity. If it is a list, comparison, roundup, or article covering multiple entities rather than a page dedicated to a single entity, answer no_match for every criterion with evidence "list/comparison page, not an entity page" and null for every enrichment.',
      `Original request: ${originalQuery}`,
      `Candidate: ${candidate.title ?? "(untitled)"} (${candidate.url})`,
      criteria.length > 0 ? `Criteria:\n${criteriaList}` : "Criteria: (none)",
      enrichments.length > 0 ? `Enrichments:\n${enrichmentList}` : "Enrichments: (none)",
      `Page content:\n${pageContent}`,
    ].join("\n\n"),
    schema: outputSchema,
  });

  const verdictById = new Map(object.criteria.map((entry) => [normalizeId(entry.id), entry]));
  const valueById = new Map(object.enrichments.map((entry) => [normalizeId(entry.id), entry]));

  return {
    values: enrichments.map((enrichment, index) => {
      const entry = valueById.get(`E${index + 1}`);
      const value = entry?.value ?? null;
      return { enrichmentId: enrichment.id, value: value === null ? null : String(value) };
    }),
    verdicts: criteria.map((criterion, index) => {
      const entry = verdictById.get(`C${index + 1}`);
      if (!entry) {
        return {
          criterionId: criterion.id,
          evidence: "model returned no verdict for this criterion",
          verdict: "needs_review",
        };
      }
      return { criterionId: criterion.id, evidence: entry.evidence, verdict: entry.verdict };
    }),
  };
};
