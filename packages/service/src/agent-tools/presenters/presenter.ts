/**
 * How the agent tools present procedure results to a model. Each presenter checks the agent's
 * input against the tool's schema (the procedure's own, with an agent page size for a few lists),
 * calls its procedure through the app router with what that made of it (so auth, scopes, roles,
 * validation and DTO projections are the router's own) and turns the DTO into compact JSON:
 * record values keyed by attribute slug (cut in lists and write results, and named as cut),
 * absolute links, invitations with their link. Each namespace's presenters are in its own file
 * here (`./records`), gathered by `./index`.
 *
 * Procedures without a presenter of their own pass their result through whole (`passThrough`):
 * reads are bounded by the read limit (`MAX_READ_RESULT_CHARS`, which refuses rather than cuts),
 * writes by their input. Write presenters stay small whatever the write (at most 100 record
 * entries).
 */
import type { WorkspaceInput } from "@repo/contract/base";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import type { ORPCContext } from "../../orpc-context";
import type { RecordLinks } from "../compact";
import type { ObjectIndex } from "../object-index";
import { openObjectIndex } from "../object-index";

/** Who the result is for: links point at the app's `origin`, in its `workspace` (`RecordLinks`). */
export interface PresentView extends RecordLinks {
  organizationId: string;
}

export interface PresenterCall {
  /** The router context the procedure is called with (the caller's principal). */
  context: ORPCContext;
  view: PresentView;
}

/**
 * A result as JSON for a model: its text (what MCP sends, and what the read limit measures) and
 * the value it reads as (what the copilot gets).
 */
export interface PresentedJson {
  text: string;
  value: JsonValue;
}

/** A tool call: the issues of an input the tool's schema refused, or the presented result. */
type Presented =
  | { issues: readonly z.core.$ZodIssue[]; ok: false }
  | ({ ok: true } & PresentedJson);

export interface Presenter {
  /** The tool's input: the procedure's own, with a page size that fits a model's context. */
  input: z.ZodObject;
  /**
   * Checks the agent's input against `input` (the router checks what that made of it as the
   * procedure's own), calls the procedure, and presents its result.
   */
  present: (args: z.output<z.ZodObject>, call: PresenterCall) => Promise<Presented>;
}

/** The input of a tool that takes nothing but its workspace. */
export const NO_INPUT = z.object({});

/**
 * A list's `limit` for agents: narrower than the procedure's own, so a page fits a model's
 * context.
 */
export const agentLimit = (pageDefault: number, max: number) =>
  z.number().int().min(1).max(max).default(pageDefault).describe(`Page size (at most ${max})`);

/** A tool's input once checked: what the agent sent, in the workspace its credential acts in. */
export type CheckedInput<TInput extends z.ZodObject> = z.output<TInput> & WorkspaceInput;

/**
 * A presenter that checks the agent's input against `input`, the one check before the router's,
 * and has `answer` call the procedure with what that made of it and present the result. The
 * workspace is the credential's (`view.workspace`), never the agent's to name.
 */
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

/** A presenter that turns the procedure's answer into the JSON `present` makes of it. */
export const presenter = <TInput extends z.ZodObject>(
  input: TInput,
  present: (input: CheckedInput<TInput>, call: PresenterCall) => Promise<JsonValue>,
): Presenter =>
  checked(input, async (parsed, presenterCall) => {
    const value = await present(parsed, presenterCall);
    return { text: JSON.stringify(value), value };
  });

/**
 * A value as JSON, as the HTTP API would send it (dates as ISO text, nothing undefined). What
 * `JSON.parse` returns is JSON already, so it isn't checked again.
 */
export const jsonOf = <TValue>(value: TValue): PresentedJson => {
  const text = JSON.stringify(value) ?? "null";
  const json: JsonValue = JSON.parse(text);
  return { text, value: json };
};

/** Part of a presented result as JSON (`jsonOf`). */
export const toJson = <TValue>(value: TValue): JsonValue => jsonOf(value).value;

/**
 * The procedure's answer with the index of the object it is about, read alongside the call
 * instead of after it. The index is only used once the call answered: a refused call reports its
 * own error, never the index's.
 */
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

/** A namespace's presenters, by procedure path (`records.list`). */
export type Presenters = Readonly<Record<string, Presenter>>;
