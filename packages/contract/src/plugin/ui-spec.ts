import { z } from "zod";

import type { Access } from "../access.ts";
import { fieldRefSchema } from "../field/field-ref.ts";
import { selectOptionColorSchema } from "../field/field-schema.ts";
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
import type { FilterRef, SpecFilterValue, SpecFilterValues } from "./spec-filters.ts";
import { filterRefOf, filterRefValueOf, NO_FILTER_VALUES } from "./spec-filters.ts";
import { localIdSchema } from "./type-id.ts";
import {
  barsNodeSchema,
  cohortsNodeSchema,
  distributionNodeSchema,
  donutNodeSchema,
  dumbbellNodeSchema,
  flowNodeSchema,
  funnelNodeSchema,
  geoMapNodeSchema,
  heatmapNodeSchema,
  intervalsNodeSchema,
  keyValuesNodeSchema,
  kpiNodeSchema,
  kpisNodeSchema,
  leaderboardNodeSchema,
  periodFilterNodeSchema,
  pointMapNodeSchema,
  scatterNodeSchema,
  segmentedBarNodeSchema,
  selectFilterNodeSchema,
  smallMultiplesNodeSchema,
  tableNodeSchema,
  timelineNodeSchema,
  timeSeriesNodeSchema,
  treemapNodeSchema,
  waterfallNodeSchema,
} from "./ui-spec-dashboard.ts";
import type { DataRef } from "./ui-spec-refs.ts";
import {
  bindingKeySchema,
  dataRefSchema,
  numberFormatFields,
  numberSchema,
  textSchema,
} from "./ui-spec-refs.ts";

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
  /** Of one page. */
  params: 5,
  /** Of one tabs node. */
  tabs: 8,
} as const;

const SPEC_CONTEXT_KEYS = ["object", "recordId"] as const;

type SpecContextKey = (typeof SPEC_CONTEXT_KEYS)[number];

export type SpecContext = Readonly<Record<SpecContextKey, string>>;

/** A page's params as its URL gives them. */
export type SpecParams = Readonly<Record<string, string>>;

const paramNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/u, "Expected camelCase, at most 40 characters")
  .describe("A page's param, by its name (company)");

export const pageParamsSchema = z
  .record(
    paramNameSchema,
    z.strictObject({
      description: z.string().trim().min(1).max(200).describe("What it names: A company's id"),
      optional: z
        .boolean()
        .optional()
        .describe("Default false: without it the page asks for it and reads nothing"),
    }),
  )
  .refine(
    (params) => Object.keys(params).length <= UI_SPEC_LIMITS.params,
    `At most ${UI_SPEC_LIMITS.params} params`,
  )
  .describe(
    'What the page\'s URL names (?company=7); its spec reads one with { "$param": "company" } anywhere in an input',
  );

export type PageParams = z.infer<typeof pageParamsSchema>;

/** What a link to a page needs of it: its params. */
interface PageSignature {
  params: PageParams;
}

/** Its plugin's pages by local id: what a spec's links may open. */
export type PageIndex = ReadonlyMap<string, PageSignature>;

/** Where a spec draws: a panel in a place, or a page with its params. */
export type SpecHome = PlaceId | { page: PageSignature };

const isPageHome = (home: SpecHome): home is { page: PageSignature } => typeof home === "object";

const inputSchema = jsonObjectSchema.describe(
  'The procedure\'s input, without workspace (the host names it). On a record page\'s panel, { "$context": "recordId" } or { "$context": "object" } stands for the record shown or its object\'s slug, anywhere in it; on a page, { "$param": "<name>" } for one of its params; { "$filter": "<name>" } for a filter node\'s value, a period\'s with at',
);

const dataBindingSchema = z.strictObject({
  input: inputSchema.optional(),
  procedure: procedureNameSchema.describe(
    "An agent tool that reads the workspace, by its procedure: records.list, objects.get",
  ),
});

export type DataBinding = z.infer<typeof dataBindingSchema>;

const actionSchema = z
  .strictObject({
    call: procedureNameSchema.describe(
      "An agent tool that writes and can be undone, by its procedure: records.update",
    ),
    input: inputSchema.optional(),
  })
  .describe("The write the button makes; one that may overwrite data asks the viewer first");

const paramRefSchema = z.strictObject({ $param: paramNameSchema });

const buildSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .describe(
    "For a page not built yet: what it shows. The first click asks the copilot to build it; once it exists, clicks open it",
  );

const pageIdSchema = localIdSchema.describe("A page of this plugin, by its id");

const linkTargetSchema = z.union([
  z.strictObject({ object: slugSchema, recordId: recordIdSchema }).describe("A record's page"),
  z.strictObject({ object: slugSchema }).describe("An object's records"),
  z
    .strictObject({ href: z.url({ protocol: /^https$/u }).max(2000) })
    .describe("A page outside the app, opened in a new tab"),
  z
    .strictObject({
      build: buildSchema.optional(),
      page: pageIdSchema,
      params: z
        .record(paramNameSchema, z.union([z.string().max(500), paramRefSchema]))
        .optional()
        .describe(
          'Its params: literal text, or { "$param": "<name>" } to pass on one of this page\'s',
        ),
    })
    .describe("A page of this plugin"),
]);

const openSchema = z
  .strictObject({
    build: buildSchema.optional(),
    page: pageIdSchema,
    param: paramNameSchema.describe("The page's param each record's id fills"),
  })
  .describe("Opens each record on a page of this plugin instead of its own (an account overview)");

export type PageOpen = z.infer<typeof openSchema>;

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
    ...numberFormatFields,
    goodWhen: z
      .enum(["up", "down"])
      .optional()
      .describe("Which way is good: down for costs or churn, colors the change; default up"),
    label: z.string().trim().min(1).max(60),
    previous: numberSchema
      .optional()
      .describe(
        "The same measure for the period before, to show the change; leave it out rather than guess",
      ),
    type: z.literal("stat"),
    value: numberSchema,
  })
  .describe("A number with its label, and its change from the period before");

const recordListNodeSchema = z
  .strictObject({
    data: bindingKeySchema.describe("A records.list binding"),
    empty: z.string().max(200).optional().describe("Shown when it lists none"),
    open: openSchema.optional(),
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
    open: openSchema.optional(),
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
    previous: bindingKeySchema
      .optional()
      .describe(
        "A records.aggregate binding of the same measure over the period before, to show the change",
      ),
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
  .describe("A link to a page of the app or of this plugin, or a literal https one");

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
    ...numberFormatFields,
    label: z.string().trim().min(1).max(60),
    max: z
      .union([z.number().positive(), dataRefSchema])
      .optional()
      .describe("What full is, a goal or a target; default 100"),
    type: z.literal("progress"),
    value: numberSchema,
  })
  .describe(
    "How far a number is toward its max or goal, as a bar with its label and percent; with a format it reads $420K of $500K",
  );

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
      span: z
        .literal([1, 2, 3, 4])
        .optional()
        .describe("In a grid, how many of its columns it takes; default 1"),
      title: textSchema.optional(),
      type: z.literal("card"),
    })
    .describe("Its children, in a column, on a panel of their own under an optional title"),
  z
    .strictObject({
      get children() {
        return z.array(uiNodeSchema).min(1).max(UI_SPEC_LIMITS.children);
      },
      description: textSchema.optional(),
      title: textSchema.optional(),
      type: z.literal("section"),
    })
    .describe(
      "A titled part of a page: its heading and a line saying what it shows, then its children",
    ),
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
  kpiNodeSchema,
  kpisNodeSchema,
  periodFilterNodeSchema,
  selectFilterNodeSchema,
  keyValuesNodeSchema,
  tableNodeSchema,
  timeSeriesNodeSchema,
  smallMultiplesNodeSchema,
  timelineNodeSchema,
  barsNodeSchema,
  leaderboardNodeSchema,
  dumbbellNodeSchema,
  distributionNodeSchema,
  intervalsNodeSchema,
  donutNodeSchema,
  segmentedBarNodeSchema,
  treemapNodeSchema,
  waterfallNodeSchema,
  funnelNodeSchema,
  flowNodeSchema,
  scatterNodeSchema,
  heatmapNodeSchema,
  cohortsNodeSchema,
  geoMapNodeSchema,
  pointMapNodeSchema,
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
    case "card":
    case "section": {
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

export type InputRef =
  | { key: SpecContextKey; kind: "context" }
  | { kind: "filter"; ref: FilterRef }
  | { kind: "param"; name: string };

const inputRefOf = (value: JsonValue) => {
  if (!isJsonObject(value)) {
    return null;
  }

  const filter = filterRefOf(value);

  if (filter !== null) {
    return { kind: "filter", ref: filter } satisfies InputRef;
  }

  if (Object.keys(value).length !== 1) {
    return null;
  }

  if (isContextKey(value.$context)) {
    return { key: value.$context, kind: "context" } satisfies InputRef;
  }

  const name = value.$param;

  return name !== undefined && isText(name) ? ({ kind: "param", name } satisfies InputRef) : null;
};

/** The viewer's filters, and their today (YYYY-MM-DD) that periods count back from. */
export interface SpecFilterScope {
  today: string;
  values: SpecFilterValues;
}

const NO_FILTERS: SpecFilterScope = { today: "1970-01-01", values: NO_FILTER_VALUES };

const contextRefOf = (value: JsonValue) => {
  const ref = inputRefOf(value);

  return ref?.kind === "context" ? ref.key : undefined;
};

type ResolvedInput =
  | { input: JsonObject; ok: true }
  | { missing: InputRef; ok: false; reason: "missing" }
  | { filter: string; ok: false; reason: "unchosen" }
  | { ok: false; reason: "off" };

type RefValue = { kind: "drop" } | { kind: "value"; value: JsonValue };

const DROP: RefValue = { kind: "drop" };

const valueOf = (value: JsonValue | undefined) =>
  value === undefined ? null : ({ kind: "value", value } satisfies RefValue);

/**
 * The input with each ref put in, or the first ref it can't: no record off a record page, a param
 * the URL lacks, a filter the spec lacks. A filter with nothing chosen leaves out the nearest
 * object in a list holding it (a filter's condition), or else stands for null (a SQL param); off
 * when it reads the period before while comparing is off. For a write, a filter with nothing
 * chosen is `unchosen` instead: the write waits for a pick rather than clearing a value.
 */
export const resolveInputOrMissing = (
  input: JsonObject,
  context: SpecContext | null,
  params: SpecParams = {},
  filters: SpecFilterScope = NO_FILTERS,
  use: "read" | "write" = "read",
) => {
  let missing: InputRef | null = null;
  let unchosen: string | null = null;
  let off = false;

  const refValue = (ref: InputRef, unset: "drop" | "null") => {
    if (ref.kind === "context") {
      return valueOf(context?.[ref.key]);
    }

    if (ref.kind === "param") {
      return valueOf(Object.hasOwn(params, ref.name) ? params[ref.name] : undefined);
    }

    const value = filterRefValueOf(ref.ref, filters.values, filters.today);

    switch (value.kind) {
      case "missing": {
        return null;
      }

      case "off": {
        off = true;

        return valueOf(null);
      }

      case "unset": {
        if (use === "write") {
          unchosen ??= ref.ref.$filter;

          return valueOf(null);
        }

        return unset === "drop" ? DROP : valueOf(null);
      }

      case "value": {
        return valueOf(value.value);
      }

      default: {
        return value satisfies never;
      }
    }
  };

  const resolve: (value: JsonValue, unset: "drop" | "null") => RefValue = (
    value: JsonValue,
    unset: "drop" | "null",
  ) => {
    const ref = inputRefOf(value);

    if (ref !== null) {
      const resolved = refValue(ref, unset);

      if (resolved === null) {
        missing ??= ref;

        return { kind: "value", value: null };
      }

      return resolved;
    }

    if (Array.isArray(value)) {
      const items: JsonValue[] = [];

      for (const item of value) {
        const resolved = resolve(item, unset);

        if (resolved.kind === "value") {
          items.push(resolved.value);
        } else if (!isJsonObject(item) || inputRefOf(item) !== null) {
          return DROP;
        }
      }

      return { kind: "value", value: items };
    }

    if (!isJsonObject(value)) {
      return { kind: "value", value };
    }

    const entries: [string, JsonValue][] = [];

    for (const [name, item] of Object.entries(value)) {
      const resolved = resolve(item, unset);

      if (resolved.kind === "drop") {
        return DROP;
      }

      entries.push([name, resolved.value]);
    }

    return { kind: "value", value: Object.fromEntries(entries) };
  };

  const resolved = Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      const dropping = resolve(value, "drop");

      if (dropping.kind === "value") {
        return [key, dropping.value];
      }

      const nulled = resolve(value, "null");

      return [key, nulled.kind === "value" ? nulled.value : null];
    }),
  );

  if (missing !== null) {
    return { missing, ok: false, reason: "missing" } satisfies ResolvedInput;
  }

  if (unchosen !== null) {
    return { filter: unchosen, ok: false, reason: "unchosen" } satisfies ResolvedInput;
  }

  return (
    off ? { ok: false, reason: "off" } : { input: resolved, ok: true }
  ) satisfies ResolvedInput;
};

/** Null when a ref can't resolve. */
export const resolveInput = (
  input: JsonObject,
  context: SpecContext | null,
  params: SpecParams = {},
  filters: SpecFilterScope = NO_FILTERS,
) => {
  const resolved = resolveInputOrMissing(input, context, params, filters);

  return resolved.ok ? resolved.input : null;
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

type FilterKind = "choices" | "period" | "select";

type FilterKinds = ReadonlyMap<string, FilterKind>;

const filterDiagnostic = (ref: FilterRef, at: string, filters: FilterKinds) => {
  const kind = filters.get(ref.$filter);

  if (kind === undefined) {
    return [
      {
        message: `No filter ${ref.$filter}: add a periodFilter or selectFilter named so`,
        path: at,
      },
    ];
  }

  if (kind === "period" && ref.at === undefined) {
    return [
      {
        message: `${ref.$filter} is a period: say which date with at (start, end, previousStart, previousEnd)`,
        path: at,
      },
    ];
  }

  if (kind !== "period" && ref.at !== undefined) {
    return [{ message: `${ref.$filter} is a choice, not a period: drop at`, path: `${at}.at` }];
  }

  return kind === "choices" && /\.input\.params\[\d+\]$/u.test(at)
    ? [
        {
          message: `${ref.$filter} picks several, which a SQL param can't hold: make it single, or filter a record read with it`,
          path: at,
        },
      ]
    : [];
};

const refDiagnostic = (ref: InputRef, at: string, home: SpecHome, filters: FilterKinds) => {
  if (ref.kind === "filter") {
    return filterDiagnostic(ref.ref, at, filters);
  }

  if (ref.kind === "context") {
    return isPageHome(home) || !isRecordPlace(home)
      ? [{ message: "Only a record page's panel has a $context", path: at }]
      : [];
  }

  if (!isPageHome(home)) {
    return [{ message: "Only a page has a $param", path: at }];
  }

  return Object.hasOwn(home.page.params, ref.name)
    ? []
    : [{ message: `The page has no param ${ref.name}: declare it in its params`, path: at }];
};

const inputDiagnostics = (
  input: JsonObject | undefined,
  path: string,
  home: SpecHome,
  filters: FilterKinds,
) => {
  if (input === undefined) {
    return [];
  }

  const diagnostics: UiSpecDiagnostic[] =
    "workspace" in input
      ? [{ message: "Leave workspace out: the host names it", path: `${path}.workspace` }]
      : [];

  const visit = (value: JsonValue, at: string) => {
    const ref = inputRefOf(value);

    if (ref !== null) {
      diagnostics.push(...refDiagnostic(ref, at, home, filters));
    } else if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        visit(item, `${at}[${index}]`);
      }
    } else if (isJsonObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key.startsWith("$")) {
          diagnostics.push({
            message: `Only { "$context": "recordId" }, { "$context": "object" }, { "$param": "<name>" } or { "$filter": "<name>" } may use $`,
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

const missingPageMessage = (page: string) =>
  `No page ${page} in this plugin: add it, or say in build what it shows so the first click asks the copilot to build it`;

const linkDiagnostics = (
  to: Extract<UiNodeOf<"link">["to"], { page: string }>,
  path: string,
  home: SpecHome,
  pages: PageIndex,
) => {
  const given = to.params ?? {};
  const params = inputDiagnostics(given, `${path}.to.params`, home, new Map());
  const target = pages.get(to.page);

  if (target === undefined) {
    return to.build === undefined
      ? [...params, { message: missingPageMessage(to.page), path: `${path}.to.page` }]
      : params;
  }

  const unknown = Object.keys(given)
    .filter((name) => !Object.hasOwn(target.params, name))
    .map((name) => ({
      message: `Page ${to.page} has no param ${name}`,
      path: `${path}.to.params.${name}`,
    }));

  const needed = Object.entries(target.params)
    .filter(([name, param]) => param.optional !== true && !Object.hasOwn(given, name))
    .map(([name]) => ({
      message: `Page ${to.page} needs its param ${name}`,
      path: `${path}.to.params`,
    }));

  return [...params, ...unknown, ...needed];
};

const openDiagnostics = (open: PageOpen | undefined, path: string, pages: PageIndex) => {
  if (open === undefined) {
    return [];
  }

  const target = pages.get(open.page);

  if (target === undefined) {
    return open.build === undefined
      ? [{ message: missingPageMessage(open.page), path: `${path}.open.page` }]
      : [];
  }

  if (!Object.hasOwn(target.params, open.param)) {
    return [
      { message: `Page ${open.page} has no param ${open.param}`, path: `${path}.open.param` },
    ];
  }

  return Object.entries(target.params)
    .filter(([name, param]) => name !== open.param && param.optional !== true)
    .map(([name]) => ({
      message: `Page ${open.page} needs ${name} too, and a record gives only ${open.param}: make ${name} optional`,
      path: `${path}.open`,
    }));
};

const isDataRef = (value: string | number | DataRef): value is DataRef => typeof value === "object";

const dataRefsAt = (value: string | number | DataRef | undefined, at: string) =>
  value !== undefined && isDataRef(value) ? [{ path: at, ref: value }] : [];

const kpiRefsOf = (kpi: Pick<UiNodeOf<"kpi">, "previous" | "trend" | "value">, path: string) => [
  ...dataRefsAt(kpi.value, `${path}.value`),
  ...dataRefsAt(kpi.previous, `${path}.previous`),
];

const valueRefsOf = (node: UiNode, path: string) => {
  switch (node.type) {
    case "heading":
    case "text":
    case "badge":
    case "tag":
    case "callout": {
      return dataRefsAt(node.text, `${path}.text`);
    }

    case "card":
    case "section": {
      return [
        ...dataRefsAt(node.title, `${path}.title`),
        ...dataRefsAt(node.description, `${path}.description`),
      ];
    }

    case "stat": {
      return [
        ...dataRefsAt(node.value, `${path}.value`),
        ...dataRefsAt(node.previous, `${path}.previous`),
      ];
    }

    case "progress": {
      return [...dataRefsAt(node.value, `${path}.value`), ...dataRefsAt(node.max, `${path}.max`)];
    }

    case "kpi": {
      return kpiRefsOf(node, path);
    }

    case "kpis": {
      return node.items.flatMap((item, index) => kpiRefsOf(item, `${path}.items[${index}]`));
    }

    case "keyValues": {
      return node.items.flatMap((item, index) =>
        dataRefsAt(item.value, `${path}.items[${index}].value`),
      );
    }

    default: {
      return [];
    }
  }
};

interface Bound {
  key: string;
  path: string;
  reads: "aggregate" | "get" | "list" | "rows";
}

const boundAt = (key: string, path: string, reads: Bound["reads"]) => ({ key, path, reads });

const rowsAt = (key: string, path: string) => boundAt(key, path, "rows");

const trendOf = (trend: UiNodeOf<"kpi">["trend"], path: string) =>
  trend === undefined ? [] : [rowsAt(trend.data, `${path}.trend.data`)];

const ROWS_NODE_TYPES = [
  "table",
  "smallMultiples",
  "timeline",
  "bars",
  "leaderboard",
  "dumbbell",
  "distribution",
  "intervals",
  "donut",
  "segmentedBar",
  "treemap",
  "waterfall",
  "funnel",
  "flow",
  "scatter",
  "heatmap",
  "cohorts",
  "geoMap",
  "pointMap",
] as const;

const ROWS_NODE_TYPE_SET = new Set<string>(ROWS_NODE_TYPES);

const isRowsNode = (node: UiNode): node is UiNodeOf<(typeof ROWS_NODE_TYPES)[number]> =>
  ROWS_NODE_TYPE_SET.has(node.type);

const boundOf = (node: UiNode, path: string) => {
  if (isRowsNode(node)) {
    return [rowsAt(node.data, `${path}.data`)];
  }

  switch (node.type) {
    case "recordList":
    case "recordTable": {
      return [boundAt(node.data, `${path}.data`, "list")];
    }

    case "recordFields": {
      return [boundAt(node.data, `${path}.data`, "get")];
    }

    case "chart": {
      return [boundAt(node.data, `${path}.data`, "aggregate")];
    }

    case "aggregateStat": {
      return [
        boundAt(node.data, `${path}.data`, "aggregate"),
        ...(node.previous === undefined
          ? []
          : [boundAt(node.previous, `${path}.previous`, "aggregate")]),
      ];
    }

    case "kpi": {
      return trendOf(node.trend, path);
    }

    case "kpis": {
      return node.items.flatMap((item, index) => trendOf(item.trend, `${path}.items[${index}]`));
    }

    case "timeSeries": {
      return [
        rowsAt(node.data, `${path}.data`),
        ...(node.previous === undefined
          ? []
          : [rowsAt(node.previous.data, `${path}.previous.data`)]),
      ];
    }

    default: {
      return [];
    }
  }
};

/**
 * The bindings a node reads itself (not its children's), by key in the order it names them: what
 * "Where's this from?" shows for it.
 */
export const bindingKeysOf = (node: UiNode) => [
  ...new Set([
    ...valueRefsOf(node, "").map(({ ref }) => ref.$data),
    ...boundOf(node, "").map(({ key }) => key),
  ]),
];

const ROWS_PROCEDURES = [
  "sql.query",
  "savedQueries.run",
  "records.aggregate",
  "records.list",
] as const;

export type RowsProcedure = (typeof ROWS_PROCEDURES)[number];

export const isRowsProcedure = (procedure: string): procedure is RowsProcedure =>
  ROWS_PROCEDURES.some((candidate) => candidate === procedure);

const READ_PROCEDURE = {
  aggregate: "records.aggregate",
  get: "records.get",
  list: "records.list",
} as const;

const namesObject = (binding: DataBinding) => {
  const object = binding.input?.object;

  return object !== undefined && (isText(object) || contextRefOf(object) === "object");
};

const groups = (binding: DataBinding) => {
  const groupBy = binding.input?.groupBy;

  return groupBy !== undefined && !(Array.isArray(groupBy) && groupBy.length === 0);
};

const objectDiagnostics = (key: string, binding: DataBinding) =>
  binding.procedure.startsWith("records.") && !namesObject(binding)
    ? [
        {
          message: `${key} names its object (a slug, or { "$context": "object" })`,
          path: `data.${key}.input.object`,
        },
      ]
    : [];

const boundDiagnostics = (node: UiNode, bound: Bound, binding: DataBinding) => {
  const { key, path, reads } = bound;

  if (reads === "rows") {
    return isRowsProcedure(binding.procedure)
      ? objectDiagnostics(key, binding)
      : [
          {
            message: `${key} must be a rows binding: ${ROWS_PROCEDURES.join(", ")}`,
            path,
          },
        ];
  }

  const read = READ_PROCEDURE[reads];

  if (binding.procedure !== read) {
    return [{ message: `${key} must be a ${read} binding`, path }] satisfies UiSpecDiagnostic[];
  }

  const objectProblems = objectDiagnostics(key, binding);

  if (objectProblems.length > 0) {
    return objectProblems;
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

const filterOf = (node: UiNode) => {
  switch (node.type) {
    case "periodFilter": {
      return { kind: "period", name: node.name } as const;
    }

    case "selectFilter": {
      return { kind: node.multiple === true ? "choices" : "select", name: node.name } as const;
    }

    default: {
      return null;
    }
  }
};

/** Each filter a spec's nodes declare, with what it shows at first. */
export const defaultFilterValuesOf = (spec: UiSpec) =>
  new Map(
    placedNodes(spec.root).flatMap<[string, SpecFilterValue]>(({ node }) => {
      if (node.type === "periodFilter") {
        return [
          [node.name, { compare: node.compare ?? true, kind: "period", range: node.default }],
        ];
      }

      if (node.type === "selectFilter") {
        return [[node.name, { kind: "select", value: node.default ?? null }]];
      }

      return [];
    }),
  ) satisfies SpecFilterValues;

const filterKindsOf = (placed: readonly PlacedNode[]) => {
  const kinds = new Map<string, FilterKind>();
  const diagnostics: UiSpecDiagnostic[] = [];

  for (const { node, path } of placed) {
    const filter = filterOf(node);

    if (filter !== null) {
      if (kinds.has(filter.name)) {
        diagnostics.push({
          message: `Another filter is named ${filter.name}: name each one apart`,
          path: `${path}.name`,
        });
      }

      kinds.set(filter.name, filter.kind);
    }
  }

  return { diagnostics, kinds };
};

const selectDefaultDiagnostics = (node: UiNode, path: string) => {
  if (node.type !== "selectFilter" || node.default === undefined) {
    return [];
  }

  const chosen = isText(node.default) ? [node.default] : node.default;
  const values = new Set(node.options.map((option) => option.value));

  return [
    ...(Array.isArray(node.default) && node.multiple !== true
      ? [{ message: "Only a multiple filter starts with several chosen", path: `${path}.default` }]
      : []),
    ...chosen
      .filter((value) => !values.has(value))
      .map((value) => ({ message: `No option ${value} to start with`, path: `${path}.default` })),
  ];
};

const periodDefaultDiagnostics = (node: UiNode, path: string) =>
  node.type === "periodFilter" && node.presets !== undefined && !node.presets.includes(node.default)
    ? [{ message: `${node.default} isn't among its presets`, path: `${path}.default` }]
    : [];

/**
 * Empty when it renders as written; every message says what to change. `pages` are its plugin's:
 * what its links and record lists may open.
 */
export const validateUiSpec = (
  spec: UiSpec,
  accessAt: PanelAccessAt,
  home: SpecHome,
  pages: PageIndex = new Map(),
) => {
  const bindings = new Map(Object.entries(spec.data ?? {}));
  const placed = placedNodes(spec.root);
  const filters = filterKindsOf(placed);
  const diagnostics: UiSpecDiagnostic[] = [...filters.diagnostics];

  for (const [key, binding] of bindings) {
    const problem = bindingProblem(binding.procedure, accessAt);

    if (problem !== null) {
      diagnostics.push({ message: problem, path: `data.${key}.procedure` });
    }

    diagnostics.push(...inputDiagnostics(binding.input, `data.${key}.input`, home, filters.kinds));
  }

  const shown = new Set<string>();

  for (const { node, path } of placed) {
    for (const { path: at, ref } of valueRefsOf(node, path)) {
      shown.add(ref.$data);

      if (!bindings.has(ref.$data)) {
        diagnostics.push({ message: `No binding ${ref.$data} in data`, path: at });
      }
    }

    for (const bound of boundOf(node, path)) {
      shown.add(bound.key);
      const binding = bindings.get(bound.key);

      if (binding === undefined) {
        diagnostics.push({ message: `No binding ${bound.key} in data`, path: bound.path });
      } else {
        diagnostics.push(...boundDiagnostics(node, bound, binding));
      }
    }

    diagnostics.push(
      ...selectDefaultDiagnostics(node, path),
      ...periodDefaultDiagnostics(node, path),
    );

    if (node.type === "button") {
      const problem = actionProblem(node.action.call, accessAt);

      if (problem !== null) {
        diagnostics.push({ message: problem, path: `${path}.action.call` });
      }

      diagnostics.push(
        ...inputDiagnostics(node.action.input, `${path}.action.input`, home, filters.kinds),
      );
    }

    if (node.type === "link" && "page" in node.to) {
      diagnostics.push(...linkDiagnostics(node.to, path, home, pages));
    }

    if (node.type === "recordList" || node.type === "recordTable") {
      diagnostics.push(...openDiagnostics(node.open, path, pages));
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
