import { z } from "zod";

import type { Access } from "../access.ts";
import { fieldRefSchema } from "../field/field-ref.ts";
import { currencyCodeSchema, selectOptionColorSchema } from "../field/field-schema.ts";
import { slugSchema } from "../object/object-schema.ts";
import { procedureNameSchema, procedurePathOf } from "../procedure-path.ts";
import { MAX_AGGREGATE_MEASURES } from "../record/aggregate-schema.ts";
import { chartKindSchema } from "../record/aggregate-series.ts";
import { recordIdSchema } from "../record/record-ref.ts";
import { utf8Length } from "../text.ts";
import type { JsonObject, JsonValue } from "../value/value-schema.ts";
import { isJsonObject, isText, jsonObjectSchema } from "../value/value-schema.ts";
import type { PanelAccessAt } from "./frame-bridge.ts";
import { panelCallVerdict } from "./frame-bridge.ts";
import type { PlaceId } from "./places.ts";
import { isRecordPlace } from "./places.ts";

export const UI_SPEC_LIMITS = {
  bindings: 20,
  bytes: 64 * 1024,
  /** Of one layout node. */
  children: 50,
  /** Of one record table. */
  columns: 12,
  /** Of nested nodes, the root's 1. */
  depth: 8,
  /** Of one record's fields. */
  fields: 30,
  nodes: 200,
  /** Of one tabs node. */
  tabs: 8,
} as const;

const SPEC_CONTEXT_KEYS = ["object", "recordId"] as const;

type SpecContextKey = (typeof SPEC_CONTEXT_KEYS)[number];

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
      .describe('Where in its answer, dot-separated: "total.count", "records.0.id"'),
  })
  .describe(
    "A binding's answer, or the value at path in it: one text, number or yes/no, — where it holds none; a list or object there says to point path at one value",
  );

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

const linkTargetSchema = z.union([
  z.strictObject({ object: slugSchema, recordId: recordIdSchema }).describe("A record's page"),
  z.strictObject({ object: slugSchema }).describe("An object's records"),
  z
    .strictObject({ href: z.url({ protocol: /^https$/u }).max(2000) })
    .describe("A page outside the app, opened in a new tab"),
]);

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
    currency: currencyCodeSchema.optional().describe("For format currency; default USD"),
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
      .array(fieldRefSchema)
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

const askNodeSchema = z
  .strictObject({
    placeholder: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe("The box's hint; default Ask anything"),
    prompts: z
      .array(z.string().trim().min(1).max(100))
      .max(4)
      .optional()
      .describe("Questions offered under the box, each one click away"),
    type: z.literal("ask"),
  })
  .describe(
    "A box that asks the copilot: what the viewer types, or a prompt they pick, opens a new thread beside the page with it in its box, for them to send",
  );

const separatorNodeSchema = z
  .strictObject({ type: z.literal("separator") })
  .describe("A line between the parts of a panel");

const tagNodeSchema = z
  .strictObject({
    color: selectOptionColorSchema.optional().describe("Its tint; default gray"),
    text: textSchema,
    type: z.literal("tag"),
  })
  .describe("A label as a select field's option shows it: a chip tinted in its color");

const recordFieldsNodeSchema = z
  .strictObject({
    data: bindingKeySchema.describe("A records.get binding"),
    fields: z
      .array(fieldRefSchema)
      .min(1)
      .max(UI_SPEC_LIMITS.fields)
      .optional()
      .describe("The fields to show, by slug, in order; default every field"),
    type: z.literal("recordFields"),
  })
  .describe("One record's fields as labels and values, each drawn as its field type shows it");

const progressNodeSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(60),
    max: z
      .union([z.number().positive(), dataRefSchema])
      .optional()
      .describe("What full is; default 100"),
    type: z.literal("progress"),
    value: z.union([z.number(), dataRefSchema]),
  })
  .describe("How far a number is toward its max, as a bar with its label and percent");

const calloutNodeSchema = z
  .strictObject({
    text: textSchema,
    title: z.string().trim().min(1).max(100).optional(),
    tone: z
      .enum(["default", "warning", "destructive"])
      .optional()
      .describe("Default default; warning for a caution, destructive for a problem"),
    type: z.literal("callout"),
  })
  .describe("A note set apart from the rest: a tip, a caution or a problem");

/** Additive only: stored specs carry no version and must keep parsing. */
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
  z
    .strictObject({
      get children() {
        return z.array(uiNodeSchema).min(1).max(UI_SPEC_LIMITS.children);
      },
      description: textSchema.optional(),
      title: textSchema.optional(),
      type: z.literal("card"),
    })
    .describe("Its children, in a column, on a panel of their own under an optional title"),
  z
    .strictObject({
      get tabs() {
        return z
          .array(
            z.strictObject({
              get content() {
                return uiNodeSchema;
              },
              label: z.string().trim().min(1).max(40),
            }),
          )
          .min(2)
          .max(UI_SPEC_LIMITS.tabs);
      },
      type: z.literal("tabs"),
    })
    .describe("Tabs, each a label and one node (a stack for several), the first shown at first"),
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
  askNodeSchema,
  separatorNodeSchema,
  tagNodeSchema,
  recordFieldsNodeSchema,
  progressNodeSchema,
  calloutNodeSchema,
]);

export type UiNode = z.infer<typeof uiNodeSchema>;

export type UiNodeType = UiNode["type"];

export type UiNodeOf<T extends UiNodeType> = Extract<UiNode, { type: T }>;

interface PlacedNode {
  depth: number;
  node: UiNode;
  path: string;
}

/** A node's own nodes, each with where it sits under it. */
export const childNodesOf = (node: UiNode) => {
  switch (node.type) {
    case "stack":
    case "grid":
    case "card": {
      return node.children.map((child, index) => ({ at: `.children[${index}]`, node: child }));
    }

    case "tabs": {
      return node.tabs.map((tab, index) => ({ at: `.tabs[${index}].content`, node: tab.content }));
    }

    default: {
      return [] satisfies { at: string; node: UiNode }[];
    }
  }
};

const placedNodes = (root: UiNode) => {
  const placed: PlacedNode[] = [];

  const visit = (node: UiNode, path: string, depth: number) => {
    placed.push({ depth, node, path });

    for (const child of childNodesOf(node)) {
      visit(child.node, `${path}${child.at}`, depth + 1);
    }
  };

  visit(root, "root", 1);

  return placed;
};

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
    if (utf8Length(JSON.stringify(spec)) > UI_SPEC_LIMITS.bytes) {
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

const WRONG_KIND = {
  read: (name: string) => `${name} writes: a binding only reads (records.list, objects.get)`,
  write: (name: string) => `${name} only reads: a button makes a write`,
} satisfies Record<Access["kind"], (name: string) => string>;

const specCallProblem = (name: string, accessAt: PanelAccessAt, kind: Access["kind"]) => {
  const access = accessAt(procedurePathOf(name));

  if (access !== undefined && access.kind !== kind) {
    return WRONG_KIND[kind](name);
  }

  const verdict = panelCallVerdict(name, accessAt);

  return verdict.allowed ? null : verdict.reason;
};

export const bindingProblem = (name: string, accessAt: PanelAccessAt) =>
  specCallProblem(name, accessAt, "read");

export const actionProblem = (name: string, accessAt: PanelAccessAt) =>
  specCallProblem(name, accessAt, "write");

const isContextKey = (value: JsonValue | undefined): value is SpecContextKey =>
  SPEC_CONTEXT_KEYS.some((key) => key === value);

const contextRefOf = (value: JsonValue) =>
  isJsonObject(value) && Object.keys(value).length === 1 && isContextKey(value.$context)
    ? value.$context
    : undefined;

/** Null when a ref can't resolve: no record off a record page. */
export const resolveInput = (input: JsonObject, context: SpecContext | null) => {
  let missing = false;

  const resolve: (value: JsonValue) => JsonValue = (value: JsonValue) => {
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

export const valueAt = (answer: JsonValue, path?: string) => {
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

interface UiSpecDiagnostic {
  message: string;
  path: string;
}

const inputDiagnostics = (input: JsonObject | undefined, path: string, recordPanel: boolean) => {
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

const dataRefsAt = (value: string | number | DataRef | undefined, at: string) =>
  value !== undefined && isDataRef(value) ? [{ path: at, ref: value }] : [];

const valueRefsOf = (node: UiNode, path: string) => {
  switch (node.type) {
    case "heading":
    case "text":
    case "badge":
    case "tag":
    case "callout": {
      return dataRefsAt(node.text, `${path}.text`);
    }

    case "card": {
      return [
        ...dataRefsAt(node.title, `${path}.title`),
        ...dataRefsAt(node.description, `${path}.description`),
      ];
    }

    case "stat": {
      return dataRefsAt(node.value, `${path}.value`);
    }

    case "progress": {
      return [...dataRefsAt(node.value, `${path}.value`), ...dataRefsAt(node.max, `${path}.max`)];
    }

    default: {
      return [] satisfies { path: string; ref: DataRef }[];
    }
  }
};

const boundRefsOf = (node: UiNode, path: string) => {
  switch (node.type) {
    case "recordList":
    case "recordTable":
    case "recordFields":
    case "chart":
    case "aggregateStat": {
      return [{ path: `${path}.data`, ref: { $data: node.data } }] satisfies {
        path: string;
        ref: DataRef;
      }[];
    }

    default: {
      return [] satisfies { path: string; ref: DataRef }[];
    }
  }
};

const dataRefsOf = (node: UiNode, path: string) => [
  ...valueRefsOf(node, path),
  ...boundRefsOf(node, path),
];

const namesObject = (binding: DataBinding) => {
  const object = binding.input?.object;

  return object !== undefined && (isText(object) || contextRefOf(object) === "object");
};

type LaidOutRead = "records.aggregate" | "records.get" | "records.list" | null;

const readLaidOutBy = (node: UiNode) => {
  switch (node.type) {
    case "recordList":
    case "recordTable": {
      return "records.list" satisfies LaidOutRead;
    }

    case "recordFields": {
      return "records.get" satisfies LaidOutRead;
    }

    case "chart":
    case "aggregateStat": {
      return "records.aggregate" satisfies LaidOutRead;
    }

    default: {
      return null;
    }
  }
};

const groups = (binding: DataBinding) => {
  const groupBy = binding.input?.groupBy;

  return groupBy !== undefined && !(Array.isArray(groupBy) && groupBy.length === 0);
};

const laidOutDiagnostics = (node: UiNode, path: string, key: string, binding: DataBinding) => {
  const read = readLaidOutBy(node);

  if (read === null) {
    return [];
  }

  if (binding.procedure !== read) {
    return [{ message: `${key} must be a ${read} binding`, path }] satisfies UiSpecDiagnostic[];
  }

  if (!namesObject(binding)) {
    return [
      {
        message: `${key} names its object (a slug, or { "$context": "object" })`,
        path: `data.${key}.input.object`,
      },
    ] satisfies UiSpecDiagnostic[];
  }

  return (
    node.type === "aggregateStat" && groups(binding)
      ? [
          {
            message: `${key} shows one number: drop its groupBy`,
            path: `data.${key}.input.groupBy`,
          },
        ]
      : []
  ) satisfies UiSpecDiagnostic[];
};

/** Empty when it renders as written; every message says what to change. */
export const validateUiSpec = (spec: UiSpec, accessAt: PanelAccessAt, place: PlaceId) => {
  const recordPanel = isRecordPlace(place);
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
