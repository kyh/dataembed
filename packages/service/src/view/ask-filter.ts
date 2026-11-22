import { hasLiveColumn, isVisibleField } from "@repo/contract/field/field-schema";
import type { FilterOperator } from "@repo/contract/filter/filter-schema";
import {
  conditionOperatorsFor,
  filterConditionSchema,
  filterJoinSchema,
  MAX_FILTER_CONDITIONS,
  RELATIVE_DATE_HELP,
  sortListSchema,
} from "@repo/contract/filter/filter-schema";
import type { AskFilterInput } from "@repo/contract/view/view-schema";
import { z } from "zod";

import type { OneShotRuntime } from "../ai/one-shot";
import { callModelOnce, requireOneShotRuntime, workspaceStrongModel } from "../ai/one-shot";
import { section } from "../ai/prompt-sections";
import { badRequest } from "../errors";
import type { FieldRow } from "../field/field-dto";
import { registeredFieldType } from "../field/field-types";
import type { ObjectRow } from "../object/object-dto";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { resolveViewRow, updateView } from "./views";

const SKETCH_OPTIONS = 50;
const FILTER_TOKENS = 1000;

const REFERENCE_SKETCH_OPERATORS: readonly FilterOperator[] = ["isEmpty", "isNotEmpty"];

/** The fields a filter may name, as the model reads them: names, types, options, never a value. */
export const filterSketch = (fields: readonly FieldRow[]) =>
  fields.flatMap((row) => {
    const variant = registeredFieldType(row.type)?.filterVariant;

    if (variant === undefined || !hasLiveColumn(row) || !isVisibleField(row)) {
      return [];
    }

    const options = (row.config.options ?? [])
      .slice(0, SKETCH_OPTIONS)
      .map((option) => option.value);

    return [
      {
        label: row.label,
        operators:
          row.type === "record_reference"
            ? REFERENCE_SKETCH_OPERATORS
            : conditionOperatorsFor(row.type, variant, {}),
        slug: row.slug,
        type: row.type,
        ...(options.length > 0 && { options }),
      },
    ];
  });

const filterInstructions = (now: Date) =>
  [
    "You turn a person's description of the records they want into a filter for one view in dataembed, and a sort when they ask for an order. You read the object's fields, never its records.",
    'Answer with one JSON object and nothing else: {"conditions":[{"field":"<slug>","operator":"<an operator the field takes>","value":"<text>"}],"join":"and","sorts":[{"field":"<slug>","direction":"asc"}]}. join is "and" or "or". value is a list for inArray/notInArray, [from, to] for isBetween, "" for isEmpty/isNotEmpty; a select takes its option values; dates are YYYY-MM-DD.',
    RELATIVE_DATE_HELP,
    `Today is ${now.toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
    "Give sorts only when the person asks for an order, else []. Put a condition only on a field that holds what it asks about: never stretch one onto a field it has nothing to do with.",
    'If no field can express the request, answer {"conditions":[],"join":"and","sorts":[],"unanswerable":"<why, in a short sentence>"}.',
  ].join("\n\n");

/** The sections of a filter request's prompt. */
export const FILTER_SECTIONS = { fields: "fields", request: "request" } as const;

const filterPrompt = (
  object: Pick<ObjectRow, "labelPlural" | "slug">,
  fields: ReturnType<typeof filterSketch>,
  request: string,
) =>
  [
    `Object: ${object.labelPlural} (${object.slug}). Its fields, each with the operators a condition on it takes:`,
    section(FILTER_SECTIONS.fields, JSON.stringify(fields)),
    section(FILTER_SECTIONS.request, request),
  ].join("\n");

const answerSchema = z.object({
  conditions: z.array(filterConditionSchema).max(MAX_FILTER_CONDITIONS),
  join: filterJoinSchema.default("and"),
  sorts: sortListSchema.default([]),
  unanswerable: z.string().max(300).optional(),
});

const jsonIn = (text: string) => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start === -1 || end < start) {
    return null;
  }

  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
};

/** The answer's filter and sort, or why the model's reply isn't one. */
export const parseFilterAnswer = (reply: string) => {
  const parsed = answerSchema.safeParse(jsonIn(reply));

  if (!parsed.success) {
    return { kind: "unreadable" } as const;
  }

  const { unanswerable, ...answer } = parsed.data;

  return unanswerable === undefined || answer.conditions.length > 0
    ? ({ answer, kind: "answer" } as const)
    : ({ kind: "unanswerable", reason: unanswerable } as const);
};

/**
 * One model call that reads only the fields' sketch, metered in `ai_spend` as a `filter`. Its
 * answer replaces the view's filter and sort (the sort only when it gives one) for the asker
 * alone, as `views.update` would, with Undo. AI that is off (no gateway, or the copilot plugin
 * off) refuses it before anything is spent.
 */
export const askFilter = async (
  runtime: OneShotRuntime | null,
  workspace: WorkspaceContext,
  input: AskFilterInput,
  signal?: AbortSignal,
) => {
  const live = await requireOneShotRuntime(runtime, workspace);
  const { fields, object } = await resolveViewRow(workspace, input);

  const reply = await callModelOnce(live, workspace, {
    feature: "filter",
    instructions: filterInstructions(new Date()),
    maxOutputTokens: FILTER_TOKENS,
    model: await workspaceStrongModel(workspace.workspaceId),
    prompt: filterPrompt(object, filterSketch(fields), input.request),
    signal,
  });

  const parsed = parseFilterAnswer(reply);

  if (parsed.kind === "unreadable") {
    throw badRequest("The AI's answer wasn't a filter. Try saying it another way.");
  }

  if (parsed.kind === "unanswerable") {
    throw badRequest(`No filter fits that: ${parsed.reason}`);
  }

  const { conditions, join, sorts } = parsed.answer;
  const filter = { conditions, join };

  return await updateView(workspace, {
    config: sorts.length === 0 ? { filter } : { filter, sorts },
    object: input.object,
    view: input.view,
  });
};
