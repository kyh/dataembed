// Postgres refuses a NUL in text and jsonb, and jsonb a lone UTF-16 surrogate. Written values are
// refused when they hold either; what an activity entry logs beside them is cleaned instead.
import type { JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import { isJsonObject, isText } from "@repo/contract/crm/value-schema";

const NUL = "\u0000";

type UnstorableText = "nul" | "malformed";

const textProblem = (text: string): UnstorableText | null => {
  if (text.includes(NUL)) {
    return "nul";
  }
  return text.isWellFormed() ? null : "malformed";
};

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

export const toStorableText = (text: string) => text.replaceAll(NUL, "").toWellFormed();

/** For values read from a source, which nothing validated (a `json` column can hold `\u0000`). */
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
