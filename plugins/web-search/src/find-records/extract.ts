import { Output, generateText } from "ai";
import type { LanguageModel } from "ai";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { FetchedPage, PluginContext } from "@repo/plugin-sdk/server";

import { describeCandidateError, warnRaw } from "../lib/safe-error";
import type { ExtractField } from "../records/fields";
import { buildExtractionSchema, toRecordValues } from "../records/fields";
import type { UrlAttribute } from "../records/url-attribute";
import { isUrlStored, urlAttributeValue } from "../records/url-attribute";
import type { FusedResult } from "../search/fusion";
import { withTimeout } from "../search/providers/http";
import { hostKey } from "../search/url";

/** Page text handed to the model: enough for an about page, small enough for 4 in parallel. */
const PAGE_MAX_CHARS = 12_000;
const LABEL_MAX_CHARS = 200;

/**
 * Time for one candidate, page fetch and extraction together. The fetch has its own deadline
 * (10 s); the extraction gets whatever is left of `totalMs`, and at least `minExtractMs`.
 */
interface CandidateBudget {
  minExtractMs: number;
  totalMs: number;
}

/**
 * Below the run engine's step budget (~25 s), so a page the model can't read in time fails on
 * its own ("the model took too long") instead of holding the batch until the step is cut short.
 */
const CANDIDATE_BUDGET: CandidateBudget = { minExtractMs: 2000, totalMs: 20_000 };

/** Label types a page title or extracted name can be written into. */
const LABEL_TYPES = new Set(["text", "long_text"]);

/** Everything one candidate needs, resolved once per job step. */
export interface ExtractTarget {
  fields: readonly ExtractField[];
  labelAttribute: Attribute | null;
  model: LanguageModel | null;
  object: CrmObject;
  query: string;
  urlAttribute: UrlAttribute | null;
}

export type CandidateOutcome =
  | { kind: "created"; label: string; recordId: string }
  | { kind: "skipped"; reason: string }
  /** `error` is safe to show: the app's own message or a category, never provider text. */
  | { kind: "failed"; error: string }
  /** The step's time ran out before anything was written: take the candidate again. */
  | { kind: "interrupted" };

/**
 * The label attribute when a new record's name can be written to it (text, `writable.create`,
 * not the URL).
 */
export const writableLabelAttribute = (
  object: CrmObject,
  attributes: readonly Attribute[],
  urlAttribute: UrlAttribute | null,
): Attribute | null => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  if (
    !label ||
    label.id === urlAttribute?.attribute.id ||
    !label.writable.create ||
    !LABEL_TYPES.has(label.type)
  ) {
    return null;
  }
  return label;
};

/** "Acme — Widgets for everyone | Home" → "Acme": page titles lead with the name. */
export const nameFromTitle = (title: string): string =>
  title
    .split(/\s[|–—·-]\s|:\s/u)
    .map((part) => part.trim())
    .find((part) => part.length > 0) ?? title.trim();

interface Extraction {
  isMatch: boolean;
  name: string | null;
  values: Record<string, JsonValue>;
}

const extract = async (options: {
  model: LanguageModel;
  page: FetchedPage;
  signal: AbortSignal;
  target: ExtractTarget;
  timeoutMs: number;
}): Promise<Extraction> => {
  const { model, page, signal, target } = options;
  const { object } = target;
  const { output } = await generateText({
    abortSignal: withTimeout(signal, options.timeoutMs),
    model,
    output: Output.object({ schema: buildExtractionSchema(target.fields, object.labelSingular) }),
    prompt: [
      `You read one web page and decide whether it is about a single ${object.labelSingular} matching a request, then extract that ${object.labelSingular}'s details for a CRM record.`,
      "Use only the page content. Return null for anything the page does not state; never guess.",
      `Request: ${target.query}`,
      `Page: ${page.title ?? "(untitled)"} (${page.url})`,
      `Page content:\n${page.text}`,
    ].join("\n\n"),
  });
  return output;
};

const INTERRUPTED: CandidateOutcome = { kind: "interrupted" };

type Reading =
  | { kind: "read"; name: string | null; values: Record<string, JsonValue> }
  | { kind: "skipped"; reason: string };

/**
 * Reads the candidate's page. With a model, the page must load and be about one matching
 * entity, and fields are extracted from it, in what is left of the candidate's budget once the
 * page has loaded; without one, the title is all there is: the search result's, or the page's
 * when the result had none.
 */
const readCandidate = async (options: {
  budget: CandidateBudget;
  candidate: FusedResult;
  ctx: PluginContext;
  startedAt: number;
  target: ExtractTarget;
}): Promise<Reading> => {
  const { budget, candidate, ctx, startedAt, target } = options;
  const { model, object } = target;
  if (!model) {
    const page =
      candidate.title === null ? await ctx.web.fetchPage(candidate.url, { maxChars: 1 }) : null;
    const title = candidate.title ?? page?.title;
    return { kind: "read", name: title ? nameFromTitle(title) : null, values: {} };
  }
  const page = await ctx.web.fetchPage(candidate.url, { maxChars: PAGE_MAX_CHARS });
  if (!page) {
    return { kind: "skipped", reason: "the page could not be read" };
  }
  const left = budget.totalMs - (Date.now() - startedAt);
  const extraction = await extract({
    model,
    page,
    signal: ctx.signal,
    target,
    timeoutMs: Math.max(budget.minExtractMs, left),
  });
  if (!extraction.isMatch) {
    return { kind: "skipped", reason: `not a page about one ${object.labelSingular}` };
  }
  return {
    kind: "read",
    name: extraction.name ?? (page.title ? nameFromTitle(page.title) : null),
    values: toRecordValues(target.fields, extraction.values),
  };
};

/**
 * Turns one search result into a record: skip it when its page or site is already stored,
 * read it (see `readCandidate`), then create the record with its label and URL set. Re-running
 * a candidate after a crash finds the stored URL and skips, which keeps job steps idempotent
 * whenever the object has a URL attribute. Reading fits in `budget` (default
 * {@link CANDIDATE_BUDGET}), so a slow candidate fails within its step. Never throws: when
 * `ctx.signal` aborts (the step's time ran out) before the record is written, the candidate is
 * `interrupted` and nothing was written, so the next step can take it again. Failures carry safe
 * text; the raw error is logged server-side.
 */
export const processCandidate = async (options: {
  budget?: CandidateBudget;
  candidate: FusedResult;
  ctx: PluginContext;
  target: ExtractTarget;
}): Promise<CandidateOutcome> => {
  const { budget = CANDIDATE_BUDGET, candidate, ctx, target } = options;
  const { labelAttribute, object, urlAttribute } = target;
  const startedAt = Date.now();
  try {
    if (
      urlAttribute &&
      (await isUrlStored({ ctx, object, target: urlAttribute, url: candidate.url }))
    ) {
      return { kind: "skipped", reason: `already in ${object.labelPlural}` };
    }
    const reading = await readCandidate({ budget, candidate, ctx, startedAt, target });
    // A page fetch cut short reads as "couldn't load"; don't write after the step's time ran out.
    if (ctx.signal.aborted) {
      return INTERRUPTED;
    }
    if (reading.kind === "skipped") {
      return reading;
    }

    const label = (reading.name?.trim() || hostKey(candidate.url) || candidate.url).slice(
      0,
      LABEL_MAX_CHARS,
    );
    const values = { ...reading.values };
    if (labelAttribute) {
      values[labelAttribute.id] = label;
    }
    const urlValue = urlAttribute ? urlAttributeValue(urlAttribute, candidate.url) : null;
    if (urlAttribute && urlValue) {
      values[urlAttribute.attribute.id] = urlValue;
    }

    const record = await ctx.records.create({ object: object.id, values });
    return { kind: "created", label, recordId: record.id };
  } catch (error) {
    if (ctx.signal.aborted) {
      return INTERRUPTED;
    }
    warnRaw(`couldn't make a record from ${candidate.url}`, error);
    return { error: describeCandidateError(error), kind: "failed" };
  }
};
