import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow, SourceRef } from "@repo/contract/crm/value-schema";
import { sourceRefSchema } from "@repo/contract/crm/value-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";
import { findWebIdentityAttribute, parseWebUrl } from "@repo/plugin-sdk/util";

const PAGE_MAX_CHARS = 12_000;

export interface Grounding {
  /** Page text for the prompt, or null when there was no URL or the page couldn't be read. */
  page: { text: string; title: string | null; url: string } | null;
  sources: SourceRef[];
}

const storedTextSchema = z.string();

/**
 * Reads the record's website through the runtime's SSRF-guarded fetch, for prompts grounded
 * on the web. The page becomes a cited source; a missing URL or unreadable page yields no page
 * (the model is told, and answers from the record alone).
 */
export const fetchGrounding = async (options: {
  attributes: readonly Attribute[];
  ctx: PluginContext;
  record: RecordRow;
}): Promise<Grounding> => {
  const attribute = findWebIdentityAttribute(options.attributes, { writableOnly: false });
  const stored = storedTextSchema.safeParse(attribute ? options.record.values[attribute.id] : null);
  const url = stored.success ? (parseWebUrl(stored.data)?.toString() ?? null) : null;
  if (!url) {
    return { page: null, sources: [] };
  }
  const page = await options.ctx.web.fetchPage(url, { maxChars: PAGE_MAX_CHARS });
  if (!page) {
    return { page: null, sources: [] };
  }
  const source = sourceRefSchema.safeParse({
    title: page.title?.slice(0, 500) ?? undefined,
    url: page.url,
  });
  return { page, sources: source.success ? [source.data] : [] };
};
