/**
 * A workspace plugin's panel as data: a tree of nodes from a closed catalog that the host renders
 * with its own components. A spec reads through named bindings to agent-callable reads that stay
 * in the workspace and acts through agent-callable writes that can be undone, so it does nothing
 * an agent can't. It holds no code and no expressions: its only refs are a binding's answer
 * (`{ "$data": key }`) where a node shows a value, and the panel's record (`{ "$context": key }`)
 * in a call's input; its only URL is a literal https link. Client-safe and pure.
 */
import { z } from "zod";

import type { ProcedurePath } from "../agent-catalog";
import { attributeRefSchema, recordIdSchema } from "../crm/ref-schema";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import { isJsonObject, isText, jsonObjectSchema } from "../crm/value-schema";
import { slugSchema } from "../object/object-schema";
import { MAX_AGGREGATE_MEASURES } from "../record/aggregate-schema";
import { chartKindSchema } from "../record/aggregate-series";
import type { FrameCallAccess } from "./frame-bridge";
import { changesPlugins, procedureNameSchema, procedurePathOf } from "./frame-bridge";
import type { SlotId } from "./slots";

export const UI_SPEC_LIMITS = {
  bindings: 20,
  /** The spec as JSON. */
  bytes: 64 * 1024,
  /** Of one layout node. */
  children: 50,
  /** Of one record table. */
  columns: 12,
  /** Of nested nodes, the root's 1. */
  depth: 8,
  nodes: 200,
} as const;

/** What a record page's panel knows of its page; nothing elsewhere. */
const SPEC_CONTEXT_KEYS = ["object", "recordId"] as const;
type SpecContextKey = (typeof SPEC_CONTEXT_KEYS)[number];
/** The object's slug and the record's id. */
export type SpecContext = Readonly<Record<SpecContextKey, string>>;

const bindingKeySchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/u, "Expected camelCase, at most 40 characters")
  .describe("A binding of the spec's data, by its key (openDeals)");

const dataRefSchema = z
  .strictObject({
    $data: bindingKeySchema,
    path: z
      .string()
      .max(200)
      .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/u, "Expected dot-separated keys")
      .optional()
      .describe('Where in its answer, dot-separated: "total.count", "rows.0.id"'),
  })
  .describe("A binding's answer, or the value at path in it");
export type DataRef = z.infer<typeof dataRefSchema>;

const inputSchema = jsonObjectSchema.describe(
  'The procedure\'s input, without workspace (the host names it). On a record page\'s panel, { "$context": "recordId" } or { "$context": "object" } stands for the record shown or its object\'s slug, anywhere in it',
);

const dataBindingSchema = z.strictObject({
  input: inputSchema.optional(),
  procedure: procedureNameSchema.describe(
    "An agent tool that reads the workspace, by its procedure: records.list, objects.get",
  ),
});
export type DataBinding = z.infer<typeof dataBindingSchema>;

const textSchema = z
  .union([z.string().max(500), dataRefSchema])
  .describe("Literal text, or a $data ref to show a bound value");

const actionSchema = z
  .strictObject({
    call: procedureNameSchema.describe(
      "An agent tool that writes and can be undone, by its procedure: records.update",
    ),
    input: inputSchema.optional(),
  })
  .describe("The write the button makes; one that may overwrite data asks the viewer first");
export type SpecAction = z.infer<typeof actionSchema>;

const linkTargetSchema = z.union([
  z.strictObject({ object: slugSchema, recordId: recordIdSchema }).describe("A record's page"),
  z.strictObject({ object: slugSchema }).describe("An object's records"),
  z
    .strictObject({ href: z.url({ protocol: /^https$/u }).max(2000) })
    .describe("A page outside the app, opened in a new tab"),
]);
export type SpecLinkTarget = z.infer<typeof linkTargetSchema>;

const headingNodeSchema = z
  .strictObject({
    level: z.literal([2, 3, 4]).optional().describe("Default 2"),
    text: textSchema,
    type: z.literal("heading"),
  })
  .describe("A title");

const textNodeSchema = z
  .strictObject({
    text: textSchema,
    tone: z.enum(["default", "muted"]).optional(),
    type: z.literal("text"),
  })
  .describe("A paragraph");

const badgeNodeSchema = z
  .strictObject({
    text: textSchema,
    type: z.literal("badge"),
    variant: z.enum(["default", "secondary", "outline", "destructive"]).optional(),
  })
  .describe("A short label");

const statNodeSchema = z
  .strictObject({
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/u, "Expected an ISO 4217 code (USD)")
      .optional()
      .describe("For format currency; default USD"),
    format: z
      .enum(["number", "currency", "percent"])
      .optional()
      .describe("Default number; percent shows 0.25 as 25%"),
    label: z.string().trim().min(1).max(60),
    type: z.literal("stat"),
    value: z.union([z.number(), dataRefSchema]),
  })
  .describe("A number with its label");

const recordListNodeSchema = z
  .strictObject({
    data: bindingKeySchema.describe("A records.list binding"),
    empty: z.string().max(200).optional().describe("Shown when it lists none"),
    type: z.literal("recordList"),
  })
  .describe("Records by their titles, each opening its page");

const recordTableNodeSchema = z
  .strictObject({
    columns: z
      .array(attributeRefSchema)
      .min(1)
      .max(UI_SPEC_LIMITS.columns)
      .describe("The fields to show, by slug; each record's title comes first"),
    data: bindingKeySchema.describe("A records.list binding"),
    empty: z.string().max(200).optional().describe("Shown when it lists none"),
    type: z.literal("recordTable"),
  })
  .describe("Records as rows, a field per column");

const chartNodeSchema = z
  .strictObject({
    data: bindingKeySchema.describe(
      "A records.aggregate binding: its first groupBy is the axis or the slices, its measures the series (a second groupBy splits the first measure instead, stacked)",
    ),
    empty: z.string().max(200).optional().describe("Shown when nothing matches"),
    kind: chartKindSchema.optional().describe("Default bar"),
    type: z.literal("chart"),
  })
  .describe("Records grouped and measured, as a bar, line, area or pie chart");

const aggregateStatNodeSchema = z
  .strictObject({
    data: bindingKeySchema.describe("A records.aggregate binding without groupBy"),
    label: z.string().trim().min(1).max(60),
    measure: z
      .number()
      .int()
      .min(0)
      .max(MAX_AGGREGATE_MEASURES - 1)
      .optional()
      .describe("Which of its measures, from 0; default 0"),
    type: z.literal("aggregateStat"),
  })
  .describe(
    "A measure of the records a filter matches (a count, a sum) as a number with its label, formatted as its field",
  );

const linkNodeSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(100),
    to: linkTargetSchema,
    type: z.literal("link"),
  })
  .describe("A link to a page of the app, or a literal https one");

const buttonNodeSchema = z
  .strictObject({
    action: actionSchema,
    label: z.string().trim().min(1).max(60),
    type: z.literal("button"),
    variant: z.enum(["default", "secondary", "outline", "destructive"]).optional(),
  })
  .describe("A button that makes a write");

/** The catalog: every node a spec may hold, by `type`. Changes to it are additive only. */
export const uiNodeSchema = z.discriminatedUnion("type", [
  z
    .strictObject({
      get children() {
        return z.array(uiNodeSchema).min(1).max(UI_SPEC_LIMITS.children);
      },
      direction: z.enum(["vertical", "horizontal"]).optional().describe("Default vertical"),
      gap: z.enum(["sm", "md", "lg"]).optional().describe("Default md"),
      type: z.literal("stack"),
    })
    .describe("Its children in a column, or a row that wraps"),
  z
    .strictObject({
      get children() {
        return z.array(uiNodeSchema).min(1).max(UI_SPEC_LIMITS.children);
      },
      columns: z.literal([1, 2, 3, 4]).describe("On a wide panel; one on a narrow one"),
      type: z.literal("grid"),
    })
    .describe("Its children in equal columns"),
  headingNodeSchema,
  textNodeSchema,
  badgeNodeSchema,
  statNodeSchema,
  recordListNodeSchema,
  recordTableNodeSchema,
  linkNodeSchema,
  buttonNodeSchema,
  chartNodeSchema,
  aggregateStatNodeSchema,
]);
export type UiNode = z.infer<typeof uiNodeSchema>;
export type UiNodeType = UiNode["type"];
export type UiNodeOf<T extends UiNodeType> = Extract<UiNode, { type: T }>;

interface PlacedNode {
  /** The root's 1. */
  depth: number;
  node: UiNode;
  /** Where the node is, as diagnostics name it: `root.children[1]`. */
  path: string;
}

/** Every node of the tree, each with where it is. */
const placedNodes = (root: UiNode): PlacedNode[] => {
  const placed: PlacedNode[] = [];
  const visit = (node: UiNode, path: string, depth: number) => {
    placed.push({ depth, node, path });
    if (node.type === "stack" || node.type === "grid") {
      for (const [index, child] of node.children.entries()) {
        visit(child, `${path}.children[${index}]`, depth + 1);
      }
    }
  };
  visit(root, "root", 1);
  return placed;
};

const byteLength = (text: string) => new TextEncoder().encode(text).length;

export const uiSpecSchema = z
  .strictObject({
    data: z
      .record(bindingKeySchema, dataBindingSchema)
      .refine(
        (data) => Object.keys(data).length <= UI_SPEC_LIMITS.bindings,
        `At most ${UI_SPEC_LIMITS.bindings} bindings`,
      )
      .optional()
      .describe("What the panel reads, by key; nodes show it through { $data: key }"),
    root: uiNodeSchema,
  })
  .superRefine((spec, context) => {
    if (byteLength(JSON.stringify(spec)) > UI_SPEC_LIMITS.bytes) {
      context.addIssue({
        code: "custom",
        message: `At most ${UI_SPEC_LIMITS.bytes / 1024} KB as JSON`,
      });
    }
    const placed = placedNodes(spec.root);
    if (placed.length > UI_SPEC_LIMITS.nodes) {
      context.addIssue({ code: "custom", message: `At most ${UI_SPEC_LIMITS.nodes} nodes` });
    }
    const deep = placed.find(({ depth }) => depth > UI_SPEC_LIMITS.depth);
    if (deep) {
      context.addIssue({
        code: "custom",
        message: `${deep.path} is nested deeper than ${UI_SPEC_LIMITS.depth} levels`,
      });
    }
  });
export type UiSpec = z.infer<typeof uiSpecSchema>;

/** What checking a spec reads of a procedure's declared access: what a frame's call reads. */
export type SpecAccess = FrameCallAccess;
type AccessAt = (path: ProcedurePath) => SpecAccess | undefined;

/** Why a spec may not read through `name`, or null when it may. */
export const bindingProblem = (name: string, accessAt: AccessAt): string | null => {
  const access = accessAt(procedurePathOf(name));
  if (access === undefined) {
    return `${name} isn't a procedure`;
  }
  if (access.kind !== "read") {
    return `${name} writes: a binding only reads (records.list, objects.get)`;
  }
  if (access.callers !== "agents") {
    return `${name} is for people only, in the app`;
  }
  // A binding reads on render, unasked: one reaching out would go wherever its input points.
  return access.openWorld
    ? `${name} reaches outside the workspace: a panel may not read it on render`
    : null;
};

/** Why a spec's button may not call `name`, or null when it may. */
export const actionProblem = (name: string, accessAt: AccessAt): string | null => {
  const access = accessAt(procedurePathOf(name));
  if (access === undefined) {
    return `${name} isn't a procedure`;
  }
  if (access.kind !== "write") {
    return `${name} only reads: a button makes a write`;
  }
  if (access.callers !== "agents") {
    return `${name} is for people only, in the app`;
  }
  if (access.irreversible) {
    return `${name} can't be undone, so a panel may not call it`;
  }
  return changesPlugins(access) ? `${name} changes plugins, so a panel may not call it` : null;
};

const isContextKey = (value: JsonValue | undefined): value is SpecContextKey =>
  SPEC_CONTEXT_KEYS.some((key) => key === value);

/** The context key a `{ "$context": key }` ref names; undefined for any other value. */
const contextRefOf = (value: JsonValue): SpecContextKey | undefined => {
  if (!isJsonObject(value) || Object.keys(value).length !== 1 || !isContextKey(value.$context)) {
    return undefined;
  }
  return value.$context;
};

/**
 * The input with each `{ "$context": key }` replaced by the panel's value of it; null when one
 * can't be (no record off a record page).
 */
export const resolveInput = (input: JsonObject, context: SpecContext | null): JsonObject | null => {
  let missing = false;
  const resolve = (value: JsonValue): JsonValue => {
    const key = contextRefOf(value);
    if (key !== undefined) {
      if (context === null) {
        missing = true;
        return null;
      }
      return context[key];
    }
    if (Array.isArray(value)) {
      return value.map(resolve);
    }
    return isJsonObject(value)
      ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, resolve(item)]))
      : value;
  };
  const resolved = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, resolve(value)]),
  );
  return missing ? null : resolved;
};

/** The value at a data ref's `path` in a binding's answer; undefined where there is none. */
export const valueAt = (answer: JsonValue, path?: string): JsonValue | undefined => {
  let value: JsonValue | undefined = answer;
  for (const key of path?.split(".") ?? []) {
    if (Array.isArray(value)) {
      value = /^\d+$/u.test(key) ? value[Number(key)] : undefined;
    } else {
      value =
        value !== undefined && isJsonObject(value) && Object.hasOwn(value, key)
          ? value[key]
          : undefined;
    }
  }
  return value;
};

export interface UiSpecDiagnostic {
  message: string;
  /** Where in the spec: `data.deals.procedure`, `root.children[2].action.call`. */
  path: string;
}

/** What's wrong with an input's refs: `$`-keys that aren't a context ref, a context it lacks. */
const inputDiagnostics = (
  input: JsonObject | undefined,
  path: string,
  recordPanel: boolean,
): UiSpecDiagnostic[] => {
  if (input === undefined) {
    return [];
  }
  const diagnostics: UiSpecDiagnostic[] =
    "workspace" in input
      ? [{ message: "Leave workspace out: the host names it", path: `${path}.workspace` }]
      : [];
  const visit = (value: JsonValue, at: string) => {
    if (contextRefOf(value) !== undefined) {
      if (!recordPanel) {
        diagnostics.push({ message: "Only a record page's panel has a $context", path: at });
      }
    } else if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        visit(item, `${at}[${index}]`);
      }
    } else if (isJsonObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key.startsWith("$")) {
          diagnostics.push({
            message: `Only { "$context": "recordId" } or { "$context": "object" } may use $`,
            path: `${at}.${key}`,
          });
        } else {
          visit(item, `${at}.${key}`);
        }
      }
    }
  };
  visit(input, path);
  return diagnostics;
};

const isDataRef = (value: string | number | DataRef): value is DataRef => typeof value === "object";

/** The data refs a node shows, with where each is. */
const dataRefsOf = (node: UiNode, path: string): { path: string; ref: DataRef }[] => {
  const shown = (value: string | number | DataRef, at: string) =>
    isDataRef(value) ? [{ path: at, ref: value }] : [];
  switch (node.type) {
    case "heading":
    case "text":
    case "badge": {
      return shown(node.text, `${path}.text`);
    }
    case "stat": {
      return shown(node.value, `${path}.value`);
    }
    case "recordList":
    case "recordTable":
    case "chart":
    case "aggregateStat": {
      return [{ path: `${path}.data`, ref: { $data: node.data } }];
    }
    case "stack":
    case "grid":
    case "link":
    case "button": {
      return [];
    }
    default: {
      return node satisfies never;
    }
  }
};

/** Whether a records binding names its object, as a node that shows its fields needs. */
const namesObject = (binding: DataBinding) => {
  const object = binding.input?.object;
  return object !== undefined && (isText(object) || contextRefOf(object) === "object");
};

/**
 * The read whose answer a node lays out: a page of records (`RecordPage`) for record lists and
 * tables, groups of records measured (`AggregateResult`) for charts and aggregate stats.
 */
const readLaidOutBy = (node: UiNode): "records.aggregate" | "records.list" | null => {
  switch (node.type) {
    case "recordList":
    case "recordTable": {
      return "records.list";
    }
    case "chart":
    case "aggregateStat": {
      return "records.aggregate";
    }
    default: {
      return null;
    }
  }
};

/** Whether an aggregate binding groups its records (an aggregate stat shows one number). */
const groups = (binding: DataBinding) => {
  const groupBy = binding.input?.groupBy;
  return groupBy !== undefined && !(Array.isArray(groupBy) && groupBy.length === 0);
};

/** What a node at `path` that lays out binding `key`'s answer gets wrong about the binding. */
const laidOutDiagnostics = (
  node: UiNode,
  path: string,
  key: string,
  binding: DataBinding,
): UiSpecDiagnostic[] => {
  const read = readLaidOutBy(node);
  if (read === null) {
    return [];
  }
  if (binding.procedure !== read) {
    return [{ message: `${key} must be a ${read} binding`, path }];
  }
  if (!namesObject(binding)) {
    return [
      {
        message: `${key} names its object (a slug, or { "$context": "object" })`,
        path: `data.${key}.input.object`,
      },
    ];
  }
  return node.type === "aggregateStat" && groups(binding)
    ? [{ message: `${key} shows one number: drop its groupBy`, path: `data.${key}.input.groupBy` }]
    : [];
};

/**
 * What a parsed spec gets wrong for a panel in `slot`: data refs to bindings it doesn't declare
 * (or declared and never shown), bindings that don't read or aren't agents', or that a node can't
 * show, buttons whose write isn't an agent's or can't be undone, and refs in inputs it can't
 * resolve. Empty when it renders as written; every message says what to change.
 */
export const validateUiSpec = (
  spec: UiSpec,
  accessAt: AccessAt,
  slot: SlotId,
): UiSpecDiagnostic[] => {
  const recordPanel = slot.startsWith("record.");
  const bindings = new Map(Object.entries(spec.data ?? {}));
  const diagnostics: UiSpecDiagnostic[] = [];
  for (const [key, binding] of bindings) {
    const problem = bindingProblem(binding.procedure, accessAt);
    if (problem !== null) {
      diagnostics.push({ message: problem, path: `data.${key}.procedure` });
    }
    diagnostics.push(...inputDiagnostics(binding.input, `data.${key}.input`, recordPanel));
  }
  const shown = new Set<string>();
  for (const { node, path } of placedNodes(spec.root)) {
    for (const { path: at, ref } of dataRefsOf(node, path)) {
      shown.add(ref.$data);
      const binding = bindings.get(ref.$data);
      if (binding === undefined) {
        diagnostics.push({ message: `No binding ${ref.$data} in data`, path: at });
      } else {
        diagnostics.push(...laidOutDiagnostics(node, at, ref.$data, binding));
      }
    }
    if (node.type === "button") {
      const problem = actionProblem(node.action.call, accessAt);
      if (problem !== null) {
        diagnostics.push({ message: problem, path: `${path}.action.call` });
      }
      diagnostics.push(...inputDiagnostics(node.action.input, `${path}.action.input`, recordPanel));
    }
  }
  for (const key of bindings.keys()) {
    if (!shown.has(key)) {
      diagnostics.push({
        message: `No node shows ${key}: show it or drop it`,
        path: `data.${key}`,
      });
    }
  }
  return diagnostics;
};
