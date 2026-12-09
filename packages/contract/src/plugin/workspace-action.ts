import { z } from "zod";

import type { ActionTarget, ActionTargetKind } from "../action/action-schema.ts";
import { actionTargetKindSchema } from "../action/action-schema.ts";
import { iconNameSchema } from "../icon.ts";
import { procedureNameSchema } from "../procedure-path.ts";
import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isJsonObject, jsonObjectSchema } from "../value/value-schema.ts";
import type { PanelAccessAt } from "./frame-bridge.ts";
import { panelCallVerdict } from "./frame-bridge.ts";
import { localIdSchema } from "./type-id.ts";

const MAX_ACTION_PARAMS = 10;

const paramRefSchema = z.string();

const actionParamNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/u, "Expected camelCase, at most 40 characters");

const actionParamSchema = z.strictObject({
  description: z.string().trim().min(1).max(200).optional(),
  optional: z.boolean().optional().describe("Whether it may be left out; required otherwise"),
  title: z.string().trim().min(1).max(60).describe("Its label in the form a person fills in"),
  type: z.enum(["string", "number", "boolean"]),
});

type ActionParam = z.infer<typeof actionParamSchema>;

const TARGET_KEYS = {
  field: ["object", "field"],
  object: ["object"],
  records: ["object", "recordIds"],
  workspace: [],
} as const satisfies Record<ActionTargetKind, readonly (keyof ActionTarget)[]>;

type TargetKey = (typeof TARGET_KEYS)[ActionTargetKind][number] | "recordId";

interface FillTarget extends ActionTarget {
  recordId?: string;
}

const isTargetKey = (value: JsonValue | undefined): value is TargetKey =>
  value === "object" || value === "recordIds" || value === "field" || value === "recordId";

const EACH_RECORD = "$eachRecord";

export const workspaceActionSchema = z.strictObject({
  call: z
    .strictObject({
      input: jsonObjectSchema
        .optional()
        .describe(
          'The procedure\'s input, without workspace. { "$input": "<param>" } stands for what the runner gave a param, { "$target": "object" | "recordIds" | "field" } for what it runs on, anywhere in it. A records action\'s { "$eachRecord": <template> } is a list of the template once per record, { "$target": "recordId" } in it standing for that record\'s id',
        ),
      procedure: procedureNameSchema.describe(
        "The one agent tool it calls, by its procedure (records.update), as whoever runs it: their access holds",
      ),
    })
    .describe("The one call it makes"),
  description: z.string().trim().min(1).max(280),
  icon: iconNameSchema,
  id: localIdSchema,
  objects: z
    .array(z.string().min(1).max(63))
    .min(1)
    .max(20)
    .optional()
    .describe("The objects, by slug, it is offered on; on every object without one"),
  params: z
    .record(actionParamNameSchema, actionParamSchema)
    .default({})
    .refine((params) => Object.keys(params).length <= MAX_ACTION_PARAMS, {
      message: `At most ${MAX_ACTION_PARAMS} params`,
    })
    .describe("What the runner gives it, asked for in a form"),
  target: actionTargetKindSchema.describe(
    "What it runs on: the workspace, an object, records of one, or a field",
  ),
  title: z.string().trim().min(1).max(60),
});

export type WorkspaceAction = z.infer<typeof workspaceActionSchema>;

interface FoundRef {
  at: string;
  inEach: boolean;
  ref: JsonObject;
}

const refsIn: (value: JsonValue, at: string, inEach?: boolean) => FoundRef[] = (
  value,
  at,
  inEach = false,
) => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => refsIn(item, `${at}[${index}]`, inEach));
  }

  if (!isJsonObject(value)) {
    return [];
  }

  const each = value[EACH_RECORD];

  if (each !== undefined) {
    return [{ at, inEach, ref: value }, ...refsIn(each, `${at}.${EACH_RECORD}`, true)];
  }

  if ("$input" in value || "$target" in value) {
    return [{ at, inEach, ref: value }];
  }

  return Object.entries(value).flatMap(([key, item]) => refsIn(item, `${at}.${key}`, inEach));
};

const refProblem = (
  { inEach, ref }: FoundRef,
  action: Pick<WorkspaceAction, "params" | "target">,
) => {
  const keys = Object.keys(ref);

  if (keys.length !== 1) {
    return 'A reference holds only $input, $target or $eachRecord: { "$input": "<param>" }';
  }

  if (EACH_RECORD in ref) {
    if (action.target !== "records") {
      return "Only a records action has $eachRecord";
    }

    return inEach ? "$eachRecord doesn't nest" : null;
  }

  if ("$input" in ref) {
    const param = paramRefSchema.safeParse(ref.$input).data;

    return param !== undefined && param in action.params
      ? null
      : `$input names a param of this action: ${Object.keys(action.params).join(", ") || "it has none"}`;
  }

  const allowed: readonly string[] = inEach
    ? [...TARGET_KEYS[action.target], "recordId"]
    : TARGET_KEYS[action.target];

  return isTargetKey(ref.$target) && allowed.includes(ref.$target)
    ? null
    : `A ${action.target} action's $target here is one of: ${allowed.join(", ") || "none, it runs on no target"}`;
};

const WHOLE_INPUT_REF =
  'The input is an object of the call\'s fields, with references inside: { "name": { "$input": "name" } }';

/** What of a workspace action can't work: its call, and each reference in its input. */
export const workspaceActionDiagnostics = (
  action: Pick<WorkspaceAction, "call" | "params" | "target">,
  at: string,
  accessAt: PanelAccessAt,
) => {
  const verdict = panelCallVerdict(action.call.procedure, accessAt, "an action");
  const inputAt = `${at}.call.input`;

  return [
    ...(verdict.allowed ? [] : [{ message: verdict.reason, path: `${at}.call.procedure` }]),
    ...refsIn(action.call.input ?? {}, inputAt).flatMap((found) =>
      [found.at === inputAt ? WHOLE_INPUT_REF : null, refProblem(found, action)].flatMap(
        (problem) => (problem === null ? [] : [{ message: problem, path: found.at }]),
      ),
    ),
  ];
};

const paramValueSchema = ({ type }: ActionParam) => {
  switch (type) {
    case "boolean": {
      return z.boolean();
    }

    case "number": {
      return z.number();
    }

    case "string": {
      return z.string().trim().min(1).max(10_000);
    }

    default: {
      const exhaustive: never = type;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** The input a runner gives the action, as a schema: its params, each required unless optional. */
export const workspaceActionInputSchema = (params: WorkspaceAction["params"]) =>
  z.strictObject(
    Object.fromEntries(
      Object.entries(params).map(([name, param]) => {
        const value = paramValueSchema(param).meta({
          description: param.description,
          title: param.title,
        });

        return [name, param.optional === true ? value.optional() : value];
      }),
    ),
  );

const filled: (value: JsonValue, input: JsonObject, target: FillTarget) => JsonValue | undefined = (
  value,
  input,
  target,
) => {
  if (Array.isArray(value)) {
    return value.map((item) => filled(item, input, target) ?? null);
  }

  if (!isJsonObject(value)) {
    return value;
  }

  const each = value[EACH_RECORD];

  if (each !== undefined) {
    return (target.recordIds ?? []).map(
      (recordId) => filled(each, input, { ...target, recordId }) ?? null,
    );
  }

  const param = paramRefSchema.safeParse(value.$input).data;

  if (param !== undefined) {
    return input[param];
  }

  if (isTargetKey(value.$target)) {
    return target[value.$target];
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const next = filled(item, input, target);

      return next === undefined ? [] : [[key, next]];
    }),
  );
};

/** The call's input with each reference replaced; a param left out drops its key. */
export const workspaceActionCallInput = (
  action: Pick<WorkspaceAction, "call">,
  input: JsonObject,
  target: ActionTarget,
) => jsonObjectSchema.parse(filled(action.call.input ?? {}, input, target) ?? {});

/** What a target kind refuses of what it was given, or null: a field it doesn't take is refused, not ignored. */
export const workspaceActionTargetProblem = (
  action: Pick<WorkspaceAction, "objects" | "target" | "title">,
  target: ActionTarget,
) => {
  const takes: readonly string[] = TARGET_KEYS[action.target];

  const given = Object.entries(target).flatMap(([key, value]) =>
    value === undefined ? [] : [key],
  );

  const extra = given.filter((key) => !takes.includes(key));
  const missing = takes.filter((key) => !given.includes(key));

  if (extra.length > 0 || missing.length > 0) {
    return `"${action.title}" runs on ${action.target === "workspace" ? "no target" : `target.${takes.join(" and target.")}`}${extra.length > 0 ? `, not target.${extra.join(" or target.")}` : ""}.`;
  }

  if (action.target === "records" && (target.recordIds?.length ?? 0) === 0) {
    return `"${action.title}" runs on at least one record.`;
  }

  if (
    action.objects !== undefined &&
    target.object !== undefined &&
    !action.objects.includes(target.object)
  ) {
    return `"${action.title}" runs on ${action.objects.join(", ")}, not ${target.object}.`;
  }

  return null;
};
