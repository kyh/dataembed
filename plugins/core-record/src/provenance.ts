import type { Provenance } from "@repo/contract/crm/value-schema";

type Source = NonNullable<Provenance["sources"]>[number];

/** A source as a person reads it: a link only to a web page, plain text otherwise. */
export interface ShownSource {
  href: string | null;
  label: string;
}

/** Reasoning and evidence longer than this, together, start collapsed: a few lines of a section. */
const LONG_TEXT = 240;

const webUrl = (address: string): URL | null => {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url !== null && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
};

const written = (text: string | undefined): string | null => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/**
 * Sources are written by agents and plugins: only http(s) becomes a link, whatever was stored.
 * Named by its title, or else its host.
 */
export const sourceShown = ({ title, url: address }: Source): ShownSource => {
  const url = webUrl(address);
  return { href: url?.href ?? null, label: written(title) ?? url?.host ?? address };
};

export interface ShownProvenance {
  evidence: string | null;
  long: boolean;
  model: string | null;
  reasoning: string | null;
  sources: readonly ShownSource[];
}

/**
 * What a change's provenance tells a person; null when that is nothing. Not its actor: the entry
 * already names who wrote the value.
 */
export const provenanceShown = (provenance: Provenance): ShownProvenance | null => {
  const evidence = written(provenance.evidence);
  const model = written(provenance.model);
  const reasoning = written(provenance.reasoning);
  const sources = (provenance.sources ?? []).map(sourceShown);
  if (evidence === null && model === null && reasoning === null && sources.length === 0) {
    return null;
  }
  return {
    evidence,
    long: (evidence?.length ?? 0) + (reasoning?.length ?? 0) > LONG_TEXT,
    model,
    reasoning,
    sources,
  };
};
