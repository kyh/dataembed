import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate, jsonValueSchema } from "@repo/contract/crm/value-schema";
import {
  coerceBoolean,
  coerceDate,
  coerceNumber,
  coerceOption,
  coerceText,
  parseWebUrl,
} from "@repo/plugin-sdk/util";

import type { AiConfig, Verdict } from "./config";
import { VERDICTS, verdictSchema } from "./config";

const TEXT_MAX_CHARS = 10_000;

/** What the model is asked for, per output type (prompt text only). */
export const OUTPUT_TYPE_GUIDANCE: Record<AiConfig["outputType"], string> = {
  checkbox: "true or false",
  date: "a date as YYYY-MM-DD",
  number: "a plain number, without units or thousands separators",
  select: "exactly one of the allowed options",
  text: "a concise answer: a phrase, or a few sentences at most",
  url: "an absolute http(s) URL",
  verdict:
    "a verdict on whether the record meets the criterion: match (clearly meets it), partial (meets part of it), no_match (clearly does not), unknown (not enough information)",
};

const valueSchema = (config: AiConfig): z.ZodType<JsonValue> => {
  switch (config.outputType) {
    case "number": {
      return z.number().nullable();
    }
    case "checkbox": {
      return z.boolean().nullable();
    }
    case "select": {
      return z.enum(config.options).nullable().describe("One of the allowed options, or null");
    }
    case "verdict": {
      return verdictSchema;
    }
    case "date": {
      return z.string().nullable().describe("YYYY-MM-DD, or null");
    }
    case "url": {
      return z.string().nullable().describe("An absolute http(s) URL, or null");
    }
    default: {
      return z.string().nullable();
    }
  }
};

/**
 * The structured answer for one cell: the value in the attribute's output type (null when the
 * information isn't available; verdicts answer `unknown` instead), a supporting quote, and a
 * short rationale. Every key is required so strict structured-output providers accept it.
 */
export const buildOutputSchema = (config: AiConfig) =>
  z.object({
    evidence: z
      .string()
      .nullable()
      .describe("A short verbatim quote from the record or page that supports the answer, or null"),
    reasoning: z.string().describe("One or two sentences on how the answer was reached"),
    value: valueSchema(config),
  });

const coerceVerdict = (raw: JsonValue): Verdict => {
  const normalized = coerceText(raw)
    ?.toLowerCase()
    .replaceAll(/[\s-]+/gu, "_");
  return VERDICTS.find((verdict) => verdict === normalized) ?? "unknown";
};

/** A text answer (trimmed, not blank) as the output type: null when it doesn't read as one. */
const fromText = (config: AiConfig, text: string): JsonValue => {
  switch (config.outputType) {
    case "url": {
      return parseWebUrl(text)?.toString() ?? null;
    }
    case "date": {
      return coerceDate(text);
    }
    case "select": {
      return coerceOption(
        text,
        config.options.map((option) => ({ label: option, value: option })),
      );
    }
    default: {
      return text.slice(0, TEXT_MAX_CHARS);
    }
  }
};

/**
 * Turns the model's raw `value` into what the cell stores: a value of the output type, or null
 * for no answer or one that doesn't fit (not a number, an option outside the list, a malformed
 * date); `isUnfitAnswer` tells those apart. Verdicts fall back to `unknown`. Never throws.
 */
export const coerceOutputValue = (config: AiConfig, raw: JsonValue): JsonValue => {
  switch (config.outputType) {
    case "verdict": {
      return coerceVerdict(raw);
    }
    case "number": {
      return coerceNumber(raw);
    }
    case "checkbox": {
      return coerceBoolean(raw);
    }
    default: {
      const text = coerceText(raw);
      return text === null ? null : fromText(config, text);
    }
  }
};

/**
 * Whether the model answered something (not null, not blank) that isn't a value of the output
 * type. Its coerced null must not be stored: that would erase the cell's value over an answer
 * that said nothing of the kind. Only a real null means the model found nothing.
 */
export const isUnfitAnswer = (config: AiConfig, raw: JsonValue) =>
  coerceOutputValue(config, raw) === null && coerceText(raw) !== null;

/**
 * What an AI field stores, by its output type: the record service checks every written value
 * against it, the model's (`coerceOutputValue` always fits) and a person's alike. Null clears
 * the value before this is asked; with a config that no longer parses, any JSON is kept.
 */
export const storedAiValueSchema = (config: AiConfig | null): z.ZodType<JsonValue> => {
  if (!config) {
    return jsonValueSchema;
  }
  switch (config.outputType) {
    case "number": {
      return z.number({ error: "Enter a number" });
    }
    case "checkbox": {
      return z.boolean({ error: "Enter true or false" });
    }
    case "select": {
      const expected = `Pick one of: ${config.options.join(", ")}`;
      return z
        .string({ error: expected })
        .refine((value) => config.options.includes(value), expected);
    }
    case "verdict": {
      return z.enum(VERDICTS, { error: `Pick one of: ${VERDICTS.join(", ")}` });
    }
    case "date": {
      return z.string().trim().refine(isCalendarDate, "Use a date like 2025-01-31");
    }
    case "url": {
      return z
        .string()
        .refine((text) => parseWebUrl(text) !== null, "Enter a web address like https://acme.com");
    }
    default: {
      return z.string().max(TEXT_MAX_CHARS);
    }
  }
};
