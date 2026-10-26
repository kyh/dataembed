/**
 * Text our database can't store. Postgres refuses a NUL character in text and jsonb, and jsonb
 * refuses a lone UTF-16 surrogate (`JSON.stringify` writes it as an escape like `"\ud800"`,
 * which jsonb rejects). Values a caller writes are refused when they hold either (see
 * `parseFieldValue`); text a plugin reports about its work (a cell's error and provenance, often
 * model or web text) is cleaned instead.
 */
import type { JsonObject, JsonValue, Provenance } from "@repo/contract/crm/value-schema";

const NUL = "\u0000";

/**
 * A lone surrogate. In a `u` regex a well-formed pair is one astral code point, so only unpaired
 * halves are in the Surrogate category: `!LONE_SURROGATE.test(text)` is `text.isWellFormed()`.
 */
const LONE_SURROGATE = /\p{Surrogate}/u;
const LONE_SURROGATES = /\p{Surrogate}/gu;

/** Why a piece of text can't be stored: a NUL character, or text that isn't well-formed UTF-16. */
export type UnstorableText = "nul" | "malformed";

const textProblem = (text: string): UnstorableText | null => {
  if (text.includes(NUL)) {
    return "nul";
  }
  return LONE_SURROGATE.test(text) ? "malformed" : null;
};

const isText = (value: JsonValue): value is string => typeof value === "string";

const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The first problem with any string in a value, json object keys included; null when none. */
export const findUnstorableText = (value: JsonValue): UnstorableText | null => {
  if (isText(value)) {
    return textProblem(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = findUnstorableText(item);
      if (problem) {
        return problem;
      }
    }
    return null;
  }
  if (isJsonObject(value)) {
    for (const [key, inner] of Object.entries(value)) {
      const problem = textProblem(key) ?? findUnstorableText(inner);
      if (problem) {
        return problem;
      }
    }
  }
  return null;
};

/** Text made storable: NUL characters dropped, lone surrogates replaced by U+FFFD (`toWellFormed`). */
export const toStorableText = (text: string) =>
  text.replaceAll(NUL, "").replaceAll(LONE_SURROGATES, "�");

/**
 * A JSON value made storable: every string in it, object keys included, through `toStorableText`.
 * For values read from a source, which nothing validated (a `json` column can hold `\u0000`).
 */
export const toStorableJson = (value: JsonValue): JsonValue => {
  if (isText(value)) {
    return toStorableText(value);
  }
  if (Array.isArray(value)) {
    return value.map(toStorableJson);
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [toStorableText(key), toStorableJson(inner)]),
    );
  }
  return value;
};

const optionalText = (text: string | undefined) =>
  text === undefined ? undefined : toStorableText(text);

/** A cell's provenance with every string in it made storable. */
export const toStorableProvenance = (provenance: Provenance): Provenance => ({
  ...provenance,
  actor: provenance.actor && {
    ...provenance.actor,
    id: toStorableText(provenance.actor.id),
    name: toStorableText(provenance.actor.name),
  },
  evidence: optionalText(provenance.evidence),
  model: optionalText(provenance.model),
  reasoning: optionalText(provenance.reasoning),
  sources: provenance.sources?.map((source) => ({
    ...source,
    title: optionalText(source.title),
    url: toStorableText(source.url),
  })),
});
