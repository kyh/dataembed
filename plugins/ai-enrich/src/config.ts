import { z } from "zod";

import type { Attribute, AttributeConfigInput } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

/** The plugin's id (its manifest's), which namespaces its field type. */
export const AI_ENRICH_ID = "ai-enrich";
/** Local field type id; its full id is `ai-enrich/ai`. */
export const AI_FIELD_TYPE = "ai";
export const AI_ATTRIBUTE_TYPE = `${AI_ENRICH_ID}/${AI_FIELD_TYPE}`;

export const PROMPT_MAX_CHARS = 4000;
/** Bounds of a select's options, shared with the config form. */
export const MAX_OPTIONS = 50;
export const OPTION_MAX_CHARS = 200;

/** Why a config can't be saved, in words for the person editing the field. */
export const CONFIG_MESSAGES = {
  duplicateOptions: "Options must be unique.",
  invalid: "Check the AI field's settings.",
  noOptions: "Add at least one option.",
  noPrompt: "Write a prompt.",
  promptTooLong: `Keep the prompt to ${PROMPT_MAX_CHARS} characters or fewer.`,
} as const;

export const OUTPUT_TYPES = [
  "text",
  "number",
  "url",
  "date",
  "checkbox",
  "select",
  "verdict",
] as const;
export const outputTypeSchema = z.enum(OUTPUT_TYPES);
export type OutputType = z.infer<typeof outputTypeSchema>;

/** A verdict judges the record against the prompt's criterion. */
export const VERDICTS = ["match", "partial", "no_match", "unknown"] as const;
export const verdictSchema = z.enum(VERDICTS);
export type Verdict = z.infer<typeof verdictSchema>;

const groundingSchema = z.enum(["none", "web"]);

const aiConfigFields = {
  /** Fill the attribute for new records as they're created. */
  autoRun: z.boolean().default(false),
  /** `web`: read the record's website (its URL/domain attribute) and cite it. */
  grounding: groundingSchema.default("none"),
  /** Allowed answers for `select`. */
  options: z.array(z.string().trim().min(1).max(OPTION_MAX_CHARS)).max(MAX_OPTIONS).default([]),
  outputType: outputTypeSchema.default("text"),
  /** What to compute. `{{slug}}` inserts another attribute's value of the same record. */
  prompt: z
    .string({ error: CONFIG_MESSAGES.noPrompt })
    .trim()
    .min(1, CONFIG_MESSAGES.noPrompt)
    .max(PROMPT_MAX_CHARS, CONFIG_MESSAGES.promptTooLong),
};

/** `config.plugin` of an `ai-enrich/ai` attribute, validated on create and update. */
export const aiConfigSchema = z.object(aiConfigFields).superRefine((config, ctx) => {
  if (config.outputType !== "select") {
    return;
  }
  if (config.options.length === 0) {
    ctx.addIssue({ code: "custom", message: CONFIG_MESSAGES.noOptions, path: ["options"] });
  }
  if (new Set(config.options).size !== config.options.length) {
    ctx.addIssue({ code: "custom", message: CONFIG_MESSAGES.duplicateOptions, path: ["options"] });
  }
});
export type AiConfig = z.infer<typeof aiConfigSchema>;

/**
 * Checks a draft of `config.plugin` before the field is saved (the app's `validateConfig`): the
 * first problem in words, the prompt's first, or null when it can be saved. The server parses
 * the same schema again.
 */
export const validateConfigDraft = (value: JsonObject): string | null => {
  const parsed = aiConfigSchema.safeParse(value);
  if (parsed.success) {
    return null;
  }
  const { issues } = parsed.error;
  const issue = issues.find((item) => item.path[0] === "prompt") ?? issues[0];
  return issue?.message ?? CONFIG_MESSAGES.invalid;
};

/** An AI field's `config.plugin` as its config, or null when it is invalid. */
export const parseAiConfig = (plugin: JsonObject | undefined): AiConfig | null => {
  const parsed = aiConfigSchema.safeParse(plugin ?? {});
  return parsed.success ? parsed.data : null;
};

/** The config of an AI attribute, or null when it isn't one or its config is invalid. */
export const aiConfigOf = (attribute: Attribute): AiConfig | null =>
  attribute.type === AI_ATTRIBUTE_TYPE ? parseAiConfig(attribute.config.plugin) : null;

export const DEFAULT_CONFIG: AiConfig = {
  autoRun: false,
  grounding: "none",
  options: [],
  outputType: "text",
  prompt: "",
};

// The editor works on drafts, which may be incomplete (an empty prompt, a select with no
// options yet); the server validates the finished config.
const draftSchema = z.object({
  ...aiConfigFields,
  options: z.array(z.string()).default([]),
  prompt: z.string().default(""),
});

/** Reads `config.plugin` for editing, falling back to defaults for anything malformed. */
export const readConfigDraft = (value: JsonObject): AiConfig => {
  const parsed = draftSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_CONFIG;
};

/**
 * The field editor's config after a change in the AI settings form: the whole draft config with
 * the changed settings merged into `plugin`, the rest of the config kept as it was.
 */
export const withConfigChange = (
  value: AttributeConfigInput,
  patch: Partial<AiConfig>,
): AttributeConfigInput => ({
  ...value,
  plugin: { ...readConfigDraft(value.plugin ?? {}), ...patch },
});
