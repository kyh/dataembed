import { Output, generateText } from "ai";
import type { LanguageModel } from "ai";
import { z } from "zod";

import type { CrmObject } from "@repo/contract/object/object-schema";

import type { ExtractField } from "../records/fields";

export interface SearchPlan {
  /** Slugs of the fields worth extracting; null means every extractable field. */
  fieldSlugs: string[] | null;
  queries: string[];
}

const planSchema = z.object({
  fields: z
    .array(z.string())
    .describe("Slugs of the listed fields that a page about one such entity would typically state"),
  queries: z.array(z.string()).describe("Diverse web search queries, best first"),
});

const QUERY_MAX_CHARS = 300;

/** Trimmed, deduped (case-insensitively), non-empty queries, at most `max`. */
export const cleanQueries = (queries: readonly string[], max: number): string[] => {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const query of queries) {
    const text = query.replaceAll(/\s+/gu, " ").trim().slice(0, QUERY_MAX_CHARS);
    const key = text.toLowerCase();
    if (text.length > 0 && !seen.has(key)) {
      seen.add(key);
      cleaned.push(text);
    }
  }
  return cleaned.slice(0, max);
};

/** Without a model the request itself is the only query, and every field is attempted. */
export const fallbackPlan = (query: string): SearchPlan => ({
  fieldSlugs: null,
  queries: cleanQueries([query], 1),
});

const describeFields = (fields: readonly ExtractField[]): string =>
  fields
    .map(({ attribute, type }) => {
      const description = attribute.description ? `: ${attribute.description}` : "";
      return `- ${attribute.slug} (${attribute.label}, ${type})${description}`;
    })
    .join("\n");

/**
 * Asks the workspace model for 2–`maxQueries` diverse queries that surface pages about single
 * entities, and which of the object's fields such pages usually state (only those are extracted,
 * which keeps extraction prompts small and values honest).
 */
export const planSearch = async (options: {
  fields: readonly ExtractField[];
  maxQueries: number;
  model: LanguageModel;
  object: CrmObject;
  query: string;
  signal: AbortSignal;
}): Promise<SearchPlan> => {
  const { fields, maxQueries, model, object, query, signal } = options;
  const minQueries = Math.min(2, maxQueries);
  const { output } = await generateText({
    abortSignal: signal,
    model,
    output: Output.object({ schema: planSchema }),
    prompt: [
      `You plan web searches that find individual ${object.labelPlural} to add to a CRM.`,
      `Request: ${query}`,
      `Write ${minQueries} to ${maxQueries} diverse search queries. Each should surface pages dedicated to a single ${object.labelSingular} matching the request (official sites, profiles), not lists or articles. Vary the angle: synonyms, sub-segments, locations, wording such pages use. The first query should restate the request faithfully.`,
      fields.length > 0
        ? `Fields on a ${object.labelSingular} record:\n${describeFields(fields)}\nIn "fields", list the slugs a ${object.labelSingular}'s own page would typically state.`
        : `The record has no fields to fill; return an empty "fields" list.`,
    ].join("\n\n"),
  });

  const known = new Set(fields.map((field) => field.attribute.slug));
  const queries = cleanQueries(output.queries, maxQueries);
  return {
    fieldSlugs: output.fields.filter((slug) => known.has(slug)),
    queries: queries.length > 0 ? queries : fallbackPlan(query).queries,
  };
};
