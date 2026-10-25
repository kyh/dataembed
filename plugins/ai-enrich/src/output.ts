import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { AiConfig, Verdict } from "./config";
import { VERDICTS, verdictSchema } from "./config";
import { websiteUrl } from "./website";

const TEXT_MAX_CHARS = 10_000;
const DATE_PATTERN = /^(?<date>\d{4}-\d{2}-\d{2})(?:$|T)/u;

/** What the model is asked for, per output type; also shown as the type's help text. */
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

const textSchema = z
  .string()
  .transform((text) => text.trim())
  .pipe(z.string().min(1));
const numberSchema = z.union([
  z.number(),
  textSchema.transform((text) => Number(text.replaceAll(/[\s,]/gu, ""))).pipe(z.number()),
]);
const booleanSchema = z.union([
  z.boolean(),
  textSchema
    .transform((text) => text.toLowerCase())
    .pipe(z.enum(["true", "false", "yes", "no"]))
    .transform((text) => text === "true" || text === "yes"),
]);

const coerceDate = (text: string): string | null => {
  const date = DATE_PATTERN.exec(text)?.groups?.date;
  if (!date) {
    return null;
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
};

const coerceVerdict = (raw: JsonValue): Verdict => {
  const text = textSchema.safeParse(raw);
  if (!text.success) {
    return "unknown";
  }
  const normalized = text.data.toLowerCase().replaceAll(/[\s-]+/gu, "_");
  return VERDICTS.find((verdict) => verdict === normalized) ?? "unknown";
};

const coerceText = (config: AiConfig, text: string): JsonValue => {
  switch (config.outputType) {
    case "url": {
      return websiteUrl(text);
    }
    case "date": {
      return coerceDate(text);
    }
    case "select": {
      const wanted = text.toLowerCase();
      return config.options.find((option) => option.toLowerCase() === wanted) ?? null;
    }
    default: {
      return text.slice(0, TEXT_MAX_CHARS);
    }
  }
};

/**
 * Turns the model's raw `value` into what the cell stores: a value of the output type, or null
 * when it doesn't fit (not a number, an option outside the list, a malformed date). Verdicts
 * fall back to `unknown`. Never throws.
 */
export const coerceOutputValue = (config: AiConfig, raw: JsonValue): JsonValue => {
  switch (config.outputType) {
    case "verdict": {
      return coerceVerdict(raw);
    }
    case "number": {
      const parsed = numberSchema.safeParse(raw);
      return parsed.success && Number.isFinite(parsed.data) ? parsed.data : null;
    }
    case "checkbox": {
      const parsed = booleanSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    }
    default: {
      const parsed = textSchema.safeParse(raw);
      return parsed.success ? coerceText(config, parsed.data) : null;
    }
  }
};
