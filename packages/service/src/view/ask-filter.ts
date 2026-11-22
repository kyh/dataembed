import { hasLiveColumn, isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { FilterOperator } from "@repo/contract/crm/filter-schema";
import {
  conditionOperatorsFor,
  filterConditionSchema,
  filterJoinSchema,
  MAX_FILTER_CONDITIONS,
  RELATIVE_DATE_HELP,
  sortListSchema,
} from "@repo/contract/crm/filter-schema";
import type { AskFilterInput } from "@repo/contract/view/view-schema";
import type { TurnSettled } from "eve/events";
import { z } from "zod";

import { FILTER_REQUEST_PREFIX } from "../agent/availability";
import { FILTER_BUDGET_CENTS } from "../agent/budgets";
import { launchSession } from "../agent/launch";
import type { AgentRuntime } from "../agent/runtime";
import { requireCaller, requireRuntime } from "../agent/runtime";
import { cancelledForBudget } from "../agent/thread-events";
import { registeredFieldType } from "../crm/field-types";
import type { AttributeRow, ObjectRow } from "../crm/dto";
import { badRequest, preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { resolveViewRow, updateView } from "./views";

const REPLY_TIMEOUT_MS = 60_000;
const SKETCH_OPTIONS = 50;

const REFERENCE_SKETCH_OPERATORS: readonly FilterOperator[] = ["isEmpty", "isNotEmpty"];

/** The fields a filter may name, as the model reads them: names, types, options, never a value. */
export const filterSketch = (attributes: readonly AttributeRow[]) =>
  attributes.flatMap((row) => {
    const variant = registeredFieldType(row.type)?.filterVariant;

    if (variant === undefined || !hasLiveColumn(row) || !isVisibleAttribute(row)) {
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

const filterPrompt = (
  object: Pick<ObjectRow, "labelPlural" | "slug">,
  fields: ReturnType<typeof filterSketch>,
  request: string,
) =>
  [
    FILTER_REQUEST_PREFIX,
    `Object: ${object.labelPlural} (${object.slug}). Its fields, each with the operators a condition on it takes:`,
    JSON.stringify(fields),
    `The person asks for: ${JSON.stringify(request)}`,
    'Answer with one JSON object and nothing else: {"conditions":[{"attributeId":"<slug>","operator":"<an operator the field takes>","value":"<text>"}],"join":"and","sorts":[{"attributeId":"<slug>","direction":"asc"}]}. join is "and" or "or". value is a list for inArray/notInArray, [from, to] for isBetween, "" for isEmpty/isNotEmpty; a select takes its option values; dates are YYYY-MM-DD.',
    RELATIVE_DATE_HELP,
    'Give sorts only when the person asks for an order, else []. If no field can express the request, answer {"conditions":[],"join":"and","sorts":[],"unanswerable":"<why, in a short sentence>"}.',
  ].join("\n\n");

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

type Settled = { kind: "ended" } | { kind: "settled"; reply: string; settled: TurnSettled };

const settledReply = async (
  runtime: AgentRuntime,
  caller: ReturnType<typeof requireCaller>,
  sessionId: string,
) => {
  let reply = "";

  for await (const event of runtime.platform.stream(caller, sessionId, {
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
    startIndex: 0,
  })) {
    if (event.type === "content.completed" && event.data.kind === "text") {
      reply = z.string().catch("").parse(event.data.value);
    }

    if (event.type === "turn.settled") {
      return { kind: "settled", reply, settled: event } satisfies Settled;
    }
  }

  return { kind: "ended" } satisfies Settled;
};

const STOPPED = "The AI stopped before it answered. Try again.";

const requireReply = (settled: Settled) => {
  if (settled.kind === "ended") {
    throw preconditionFailed(STOPPED);
  }

  if (cancelledForBudget(settled.settled)) {
    throw preconditionFailed(
      "This request went over the AI budget a filter gets. Say it more briefly, or set the filter by hand.",
    );
  }

  if (settled.settled.data.outcome !== "completed") {
    throw preconditionFailed("The AI couldn't answer this time. Try again.");
  }

  return settled.reply;
};

/**
 * One turn of a `filter` session, which has no tools and reads only the fields' sketch: its spend
 * is metered like any session's (`ai_spend`), and its answer replaces the view's filter and sort
 * (the sort only when it gives one) for the asker alone, as `views.update` would, with Undo. AI
 * that is off (no gateway, or the
 * copilot plugin off) refuses it before anything is spent.
 */
export const askFilter = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  input: AskFilterInput,
) => {
  const live = requireRuntime(runtime);
  const { attributes, object } = await resolveViewRow(workspace, input);

  const { row } = await launchSession(live, workspace, {
    message: filterPrompt(object, filterSketch(attributes), input.request),
    principal: { kind: "person", scope: "read", userId: workspace.userId },
    values: {
      budgetCents: FILTER_BUDGET_CENTS,
      kind: "filter",
      objectId: object.id,
      progressTotal: null,
      title: `Filter: ${input.request.slice(0, 80)}`,
    },
  });

  if (row.eveSessionId === null) {
    throw preconditionFailed(STOPPED);
  }

  const reply = requireReply(await settledReply(live, requireCaller(row), row.eveSessionId));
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
