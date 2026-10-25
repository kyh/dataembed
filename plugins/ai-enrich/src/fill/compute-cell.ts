import { NoObjectGeneratedError, Output, generateText } from "ai";
import type { LanguageModel } from "ai";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { CellWrite, PluginContext } from "@repo/plugin-sdk/server";

import type { AiConfig } from "../config";
import { OUTPUT_TYPE_GUIDANCE, buildOutputSchema, coerceOutputValue } from "../output";
import { formatValue, renderPrompt } from "../template";
import type { Grounding } from "./web-grounding";
import { fetchGrounding } from "./web-grounding";

const FIELD_MAX_CHARS = 500;
const RECORD_MAX_CHARS = 6000;
const PROVENANCE_TEXT_MAX_CHARS = 4000;
const ERROR_MAX_CHARS = 500;

/** What every cell of one object shares: the model, the object's attributes, the context. */
export interface FillScope {
  attributes: readonly Attribute[];
  ctx: PluginContext;
  model: LanguageModel;
  modelId: string | null;
  object: CrmObject;
}

export interface CellTask {
  attribute: Attribute;
  config: AiConfig;
  record: RecordRow;
}

/**
 * The record as prompt context: one `- Label: value` line per visible, non-empty attribute
 * (except the one being filled), each value and the whole block capped.
 */
export const describeRecord = (
  attributes: readonly Attribute[],
  record: RecordRow,
  skipAttributeId: string,
): string => {
  const lines: string[] = [];
  let length = 0;
  for (const attribute of attributes) {
    const value = record.values[attribute.id];
    if (attribute.id === skipAttributeId || attribute.isHidden || value === undefined) {
      continue;
    }
    const text = formatValue(value);
    if (text === formatValue(null)) {
      continue;
    }
    const line = `- ${attribute.label}: ${text.slice(0, FIELD_MAX_CHARS)}`;
    if (length + line.length > RECORD_MAX_CHARS) {
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return lines.length > 0 ? lines.join("\n") : "(no values yet)";
};

const answerInstructions = (config: AiConfig): string => {
  const guidance = `Answer with ${OUTPUT_TYPE_GUIDANCE[config.outputType]}.`;
  return config.outputType === "select"
    ? `${guidance} Allowed options: ${config.options.join(" | ")}.`
    : guidance;
};

const buildPrompt = (scope: FillScope, task: CellTask, grounding: Grounding | null): string => {
  const { attribute, config, record } = task;
  const valuesBySlug = new Map(
    scope.attributes.map((candidate) => [candidate.slug, record.values[candidate.id] ?? null]),
  );
  const field = attribute.description
    ? `${attribute.label}: ${attribute.description}`
    : attribute.label;
  const sections = [
    `Field: ${field}`,
    answerInstructions(config),
    `Task:\n${renderPrompt(config.prompt, valuesBySlug)}`,
    `${scope.object.labelSingular} record:\n${describeRecord(scope.attributes, record, attribute.id)}`,
  ];
  if (grounding) {
    sections.push(
      grounding.page
        ? `Website (${grounding.page.url}): ${grounding.page.title ?? "(untitled)"}\n${grounding.page.text}`
        : "Website: not available for this record.",
    );
  }
  return sections.join("\n\n");
};

const SYSTEM_PROMPT = [
  "You fill one field of a CRM record.",
  "Use only the information provided: the record's fields and, when given, its website.",
  "Never invent facts. When the information isn't there, answer null (for verdicts: unknown).",
].join(" ");

const clip = (text: string | null | undefined, max: number): string | undefined => {
  const trimmed = text?.trim() ?? "";
  return trimmed.length > 0 ? trimmed.slice(0, max) : undefined;
};

/**
 * Computes one AI cell: renders the prompt with the record's values, optionally reads the
 * record's website, asks the model for a typed answer, and returns the cell write (`done` with
 * value and provenance, or `failed` with the error and the old value kept). Throws only when
 * the run was aborted.
 */
export const computeCell = async (scope: FillScope, task: CellTask): Promise<CellWrite> => {
  const { ctx } = scope;
  const { attribute, config, record } = task;
  try {
    const grounding =
      config.grounding === "web"
        ? await fetchGrounding({ attributes: scope.attributes, ctx, record })
        : null;
    const { output } = await generateText({
      abortSignal: ctx.signal,
      model: scope.model,
      output: Output.object({ schema: buildOutputSchema(config) }),
      prompt: buildPrompt(scope, task, grounding),
      system: SYSTEM_PROMPT,
    });
    const provenance: Provenance = {
      actor: ctx.actor,
      evidence: clip(output.evidence, PROVENANCE_TEXT_MAX_CHARS),
      model: clip(scope.modelId, 200),
      reasoning: clip(output.reasoning, PROVENANCE_TEXT_MAX_CHARS),
      sources: grounding && grounding.sources.length > 0 ? grounding.sources : undefined,
    };
    return {
      attributeId: attribute.id,
      error: null,
      provenance,
      recordId: record.id,
      status: "done",
      value: coerceOutputValue(config, output.value),
    };
  } catch (error) {
    if (ctx.signal.aborted) {
      throw error;
    }
    let message = error instanceof Error ? error.message : "The model call failed.";
    if (NoObjectGeneratedError.isInstance(error)) {
      message = `The model's answer didn't fit the ${config.outputType} format. Run it again or make the prompt more specific.`;
    }
    return {
      attributeId: attribute.id,
      error: message.slice(0, ERROR_MAX_CHARS),
      recordId: record.id,
      status: "failed",
    };
  }
};
