// Presenters turn a procedure's DTO into compact JSON for a model, one file per namespace. Without
// one a result passes through whole: reads are bounded by the read limit, writes by their input.
import type { WorkspaceInput } from "@repo/contract/base";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import type { ORPCContext } from "../../orpc-context";
import type { RecordLinks } from "../compact";
import type { ObjectIndex } from "../object-index";
import { openObjectIndex } from "../object-index";

export interface PresentView extends RecordLinks {
  organizationId: string;
}

export interface PresenterCall {
  context: ORPCContext;
  view: PresentView;
}

/** `text` is what MCP sends and the read limit measures; `value` is what the copilot gets. */
export interface PresentedJson {
  text: string;
  value: JsonValue;
}

type Presented =
  | { issues: readonly z.core.$ZodIssue[]; ok: false }
  | ({ ok: true } & PresentedJson);

export interface Presenter {
  input: z.ZodObject;
  present: (args: z.output<z.ZodObject>, call: PresenterCall) => Promise<Presented>;
  /**
   * Shapes an approved call's stored answer the way `present` shapes a live one (answerPresenter
   * sets both); absent, the approval answers it as stored.
   */
  presentResult?: (result: JsonValue, view: PresentView) => JsonValue | undefined;
}

export const NO_INPUT = z.object({});

/** Narrower than the procedure's own, so a page fits a model's context. */
export const agentLimit = (pageDefault: number, max: number) =>
  z.number().int().min(1).max(max).default(pageDefault).describe(`Page size (at most ${max})`);

export type CheckedInput<TInput extends z.ZodObject> = z.output<TInput> & WorkspaceInput;

/** The workspace is the credential's (`view.workspace`), never the agent's to name. */
export const checked = <TInput extends z.ZodObject>(
  input: TInput,
  answer: (input: CheckedInput<TInput>, call: PresenterCall) => Promise<PresentedJson>,
): Presenter => ({
  input,
  present: async (args, presenterCall) => {
    const parsed = input.safeParse(args);
    return parsed.success
      ? {
          ok: true,
          ...(await answer(
            { ...parsed.data, workspace: presenterCall.view.workspace },
            presenterCall,
          )),
        }
      : { issues: parsed.error.issues, ok: false };
  },
});

export const presenter = <TInput extends z.ZodObject>(
  input: TInput,
  present: (input: CheckedInput<TInput>, call: PresenterCall) => Promise<JsonValue>,
): Presenter =>
  checked(input, async (parsed, presenterCall) => {
    const value = await present(parsed, presenterCall);
    return { text: JSON.stringify(value), value };
  });

/**
 * A presenter that only reworks its call's answer: `presentAnswer` serves the live answer and an
 * approved call's stored one, read back through `result`, so an approval answers as the tool would.
 */
export const answerPresenter = <TInput extends z.ZodObject, TResult>(
  input: TInput,
  answer: (input: CheckedInput<TInput>, context: ORPCContext) => Promise<TResult>,
  result: z.ZodType<TResult>,
  presentAnswer: (result: TResult, view: PresentView) => JsonValue,
): Presenter => ({
  ...presenter(input, async (parsed, { context, view }) =>
    presentAnswer(await answer(parsed, context), view),
  ),
  presentResult: (stored, view) => {
    const parsed = result.safeParse(stored);
    return parsed.success ? presentAnswer(parsed.data, view) : undefined;
  },
});

/** What `JSON.parse` returns is JSON already, so it isn't checked again. */
export const jsonOf = <TValue>(value: TValue): PresentedJson => {
  const text = JSON.stringify(value) ?? "null";
  const json: JsonValue = JSON.parse(text);
  return { text, value: json };
};

export const toJson = <TValue>(value: TValue): JsonValue => jsonOf(value).value;

/** The index is used only once the call answered, so a refused call reports its own error. */
export const answerWithIndex = async <TResult>(
  answer: Promise<TResult>,
  { organizationId }: PresentView,
  object: string,
): Promise<{ index: ObjectIndex; result: TResult }> => {
  const [result, read] = await Promise.allSettled([
    answer,
    openObjectIndex(organizationId, object),
  ]);
  if (result.status === "rejected") {
    throw result.reason;
  }
  if (read.status === "rejected") {
    throw read.reason;
  }
  return { index: read.value, result: result.value };
};

export type Presenters = Readonly<Record<string, Presenter>>;
