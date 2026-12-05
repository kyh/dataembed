import type { ContractPath } from "@repo/contract";
import type { WorkspaceInput } from "@repo/contract/base";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

import type { ORPCContext } from "../../orpc-context.ts";
import type { RecordLinks } from "../compact.ts";
import { openObjectIndex } from "../object-index.ts";

export interface PresenterLinks extends RecordLinks {
  workspaceId: string;
}

export interface PresenterCall {
  context: ORPCContext;
  links: PresenterLinks;
}

/** `text` is what MCP sends and the read limit measures. */
type Presented = { issues: readonly z.core.$ZodIssue[]; ok: false } | { ok: true; text: string };

export interface Presenter {
  input: z.ZodObject;
  present: (args: z.output<z.ZodObject>, call: PresenterCall) => Promise<Presented>;
}

export const NO_INPUT = z.object({});

/** Narrower than the procedure's own, so a page fits a model's context. */
export const agentLimit = (pageDefault: number, max: number) =>
  z.number().int().min(1).max(max).default(pageDefault).describe(`Page size (at most ${max})`);

export type CheckedInput<TInput extends z.ZodObject> = z.output<TInput> & WorkspaceInput;

/**
 * The workspace is the credential's (`links.workspace`), never the agent's to name. An unknown key
 * is refused, never dropped: a misnamed `filters` would otherwise run unfiltered.
 */
export const checked = <TInputs extends z.ZodObject["shape"]>(
  input: z.ZodObject<TInputs>,
  answer: (input: CheckedInput<z.ZodObject<TInputs>>, call: PresenterCall) => Promise<string>,
) => {
  const strict = input.strict();

  return {
    input: strict,
    present: async (args, presenterCall) => {
      const parsed = strict.safeParse(args);

      return parsed.success
        ? {
            ok: true,
            text: await answer(
              { ...parsed.data, workspace: presenterCall.links.workspace },
              presenterCall,
            ),
          }
        : { issues: parsed.error.issues, ok: false };
    },
  } satisfies Presenter;
};

export const presenter = <TInputs extends z.ZodObject["shape"]>(
  input: z.ZodObject<TInputs>,
  present: (input: CheckedInput<z.ZodObject<TInputs>>, call: PresenterCall) => Promise<JsonValue>,
) =>
  checked(input, async (parsed, presenterCall) =>
    JSON.stringify(await present(parsed, presenterCall)),
  );

/** What JSON carries; an `undefined` member drops out on the way, as it does on the wire. */
type Presentable =
  | boolean
  | null
  | number
  | string
  | readonly (Presentable | undefined)[]
  | { readonly [key: string]: Presentable | undefined };

export const toJson = (value: Presentable) => {
  const text = JSON.stringify(value);

  return jsonValueSchema.parse(JSON.parse(text));
};

/** The index is used only once the call answered, so a refused call reports its own error. */
export const answerWithIndex = async <TResult>(
  answer: Promise<TResult>,
  { workspaceId }: PresenterLinks,
  object: string,
) => {
  const [result, read] = await Promise.allSettled([answer, openObjectIndex(workspaceId, object)]);

  if (result.status === "rejected") {
    throw result.reason;
  }

  if (read.status === "rejected") {
    throw read.reason;
  }

  return { index: read.value, result: result.value };
};

type ProcedureNameOf<TPath extends ContractPath> = TPath extends unknown
  ? `${TPath[0]}.${TPath[1]}`
  : never;

export type Presenters = Readonly<Partial<Record<ProcedureNameOf<ContractPath>, Presenter>>>;
