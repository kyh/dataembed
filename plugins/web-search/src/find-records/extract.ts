import { Output, generateText } from "ai";
import type { LanguageModel } from "ai";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { FetchedPage, PluginContext } from "@repo/plugin-sdk/server";

import type { ExtractField } from "../records/fields";
import { buildExtractionSchema, toRecordValues } from "../records/fields";
import type { UrlAttribute } from "../records/url-attribute";
import { isUrlStored, urlAttributeValue } from "../records/url-attribute";
import type { FusedResult } from "../search/fusion";
import { hostKey } from "../search/url";

/** Page text handed to the model: enough for an about page, small enough for 4 in parallel. */
const PAGE_MAX_CHARS = 12_000;
const LABEL_MAX_CHARS = 200;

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
  | { kind: "failed"; error: string };

/** The label attribute when a name can be written to it (text, writable, not the URL). */
export const writableLabelAttribute = (
  object: CrmObject,
  attributes: readonly Attribute[],
  urlAttribute: UrlAttribute | null,
): Attribute | null => {
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  if (
    !label ||
    label.id === urlAttribute?.attribute.id ||
    label.isReadOnly ||
    label.isSystem ||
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

const extract = async (
  target: ExtractTarget,
  model: LanguageModel,
  page: FetchedPage,
  signal: AbortSignal,
): Promise<Extraction> => {
  const { object } = target;
  const { output } = await generateText({
    abortSignal: signal,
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

type Reading =
  | { kind: "read"; name: string | null; values: Record<string, JsonValue> }
  | { kind: "skipped"; reason: string };

/**
 * Reads the candidate's page. With a model, the page must load and be about one matching
 * entity, and fields are extracted from it; without one, the title is all there is.
 */
const readCandidate = async (
  candidate: FusedResult,
  ctx: PluginContext,
  signal: AbortSignal,
  target: ExtractTarget,
): Promise<Reading> => {
  const { model, object } = target;
  const page = await ctx.web.fetchPage(candidate.url, { maxChars: PAGE_MAX_CHARS });
  if (!model) {
    const title = page?.title ?? candidate.title;
    return { kind: "read", name: title ? nameFromTitle(title) : null, values: {} };
  }
  if (!page) {
    return { kind: "skipped", reason: "the page could not be read" };
  }
  const extraction = await extract(target, model, page, signal);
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
 * whenever the object has a URL attribute. Never throws, except when `signal` aborted.
 */
export const processCandidate = async (options: {
  candidate: FusedResult;
  ctx: PluginContext;
  signal: AbortSignal;
  target: ExtractTarget;
}): Promise<CandidateOutcome> => {
  const { candidate, ctx, signal, target } = options;
  const { labelAttribute, object, urlAttribute } = target;
  try {
    if (
      urlAttribute &&
      (await isUrlStored({ ctx, object, target: urlAttribute, url: candidate.url }))
    ) {
      return { kind: "skipped", reason: `already in ${object.labelPlural}` };
    }
    const reading = await readCandidate(candidate, ctx, signal, target);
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
    if (signal.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
    return { error: message, kind: "failed" };
  }
};
