import slugify from "@sindresorhus/slugify";
import nouns from "pluralize";

import type { RecordTotal } from "./record/record-schema";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The longest start of `text` within `max` UTF-16 code units, what a `maxLength` counts, without
 * trailing spaces. Cuts between characters as a reader sees them, never inside an emoji sequence or
 * a letter with its marks and joiners.
 */
export const cutText = (text: string, max: number) => {
  if (text.length <= max) {
    return text.trimEnd();
  }
  let kept = "";
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > max) {
      break;
    }
    kept += segment;
  }
  return kept.trimEnd();
};

/** `cutText` ending in an ellipsis, when anything was cut. */
export const truncate = (text: string, max: number) =>
  text.length <= max ? text : `${cutText(text, max - 1)}…`;

export const firstLine = (text: string, max: number) => {
  const [line = ""] = text.trim().split("\n");
  return truncate(line, max);
};

const utf8 = new TextEncoder();

export const utf8Length = (text: string) => utf8.encode(text).length;

export const pluralNoun = (count: number, noun: string) =>
  count === 1 ? noun : nouns.plural(noun);

export const singularNoun = (noun: string) => nouns.singular(noun);

const countFormatter = new Intl.NumberFormat("en-US");

/** Pinned to en-US so the server and the browser render the same text. */
export const formatCount = (count: number): string => countFormatter.format(count);

export const pluralize = (count: number, noun: string) =>
  `${formatCount(count)} ${pluralNoun(count, noun)}`;

export const listSome = (items: readonly string[], max: number) =>
  `${items.slice(0, max).join(", ")}${items.length > max ? `, and ${items.length - max} more` : ""}`;

const COUNT_MARKS: Record<RecordTotal["kind"], (digits: string) => string> = {
  at_least: (digits) => `${digits}+`,
  estimate: (digits) => `~${digits}`,
  exact: (digits) => digits,
};

export const countLabel = ({ count, kind }: RecordTotal) => COUNT_MARKS[kind](formatCount(count));

export const humanize = (name: string) => {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .replaceAll(/[\s_/-]+/gu, " ")
    .trim()
    .toLowerCase();
  return words === "" ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/**
 * Words `humanize` would spell as a name: "apiKey" reads "API key", "recordIds" "Record IDs". Word
 * ends by Unicode, as `\b` sees one at any non-ASCII letter: "Idée" holds no "ID".
 */
const INITIALISMS = /(?<![\p{L}\p{M}\p{N}])(?:api|ca|id|ssl|url)(?=s?(?![\p{L}\p{M}\p{N}]))/giu;

/** A property key as a form or an approval card labels it. */
export const fieldLabel = (key: string) =>
  humanize(key).replaceAll(INITIALISMS, (word) => word.toUpperCase());

/**
 * Every ASCII symbol separates words. slugify would otherwise spell "&" as English "and", join
 * English contractions ("Ada's" → "adas") and strip "^" and "`" as accents.
 */
const SEPARATING_SYMBOLS: [string, string][] = ["&", "'", "^", "`"].map((symbol) => [symbol, " "]);

/**
 * NFKC first: transliteration passes fullwidth letters and ligatures ("Ｓａｌｅｓ", "ﬁ") through,
 * and the slug would drop them.
 */
export const asciiSlug = (text: string, separator: "_" | "-") =>
  slugify(text.normalize("NFKC"), {
    customReplacements: SEPARATING_SYMBOLS,
    decamelize: false,
    separator,
  });
