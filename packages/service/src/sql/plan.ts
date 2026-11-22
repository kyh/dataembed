import type { PlanNode } from "@repo/contract/sql/sql-schema";
import { jsonFromText } from "@repo/contract/value/value-text";
import { z } from "zod";

const detailSchema = z
  .union([
    z.string(),
    z.number().transform(String),
    z.literal(true).transform(String),
    z.array(z.union([z.string(), z.number()])).transform((items) => items.join(", ")),
  ])
  .nullable()
  .catch(null);

const planStepSchema = z.looseObject({
  "Actual Loops": z.number().optional(),
  "Actual Rows": z.number().optional(),
  "Actual Startup Time": z.number().optional(),
  "Actual Total Time": z.number().optional(),
  Alias: z.string().optional(),
  "Index Name": z.string().optional(),
  "Node Type": z.string(),
  "Plan Rows": z.number(),
  "Plan Width": z.number(),
  Plans: z.array(z.looseObject({})).optional(),
  "Relation Name": z.string().optional(),
  "Startup Cost": z.number(),
  "Total Cost": z.number(),
});

type PlanStep = z.infer<typeof planStepSchema>;

const detailsSchema = z.record(z.string(), detailSchema);

const explainedSchema = z
  .array(
    z.object({
      "Execution Time": z.number().optional(),
      Plan: planStepSchema,
      "Planning Time": z.number().optional(),
    }),
  )
  .min(1);

const OWN_FIELDS: ReadonlySet<string> = new Set([
  "Actual Loops",
  "Actual Rows",
  "Actual Startup Time",
  "Actual Total Time",
  "Alias",
  "Index Name",
  "Node Type",
  "Parent Relationship",
  "Plan Rows",
  "Plan Width",
  "Plans",
  "Relation Name",
  "Schema",
  "Startup Cost",
  "Total Cost",
]);

const relationOf = (step: PlanStep) => {
  const relation = step["Relation Name"] ?? null;
  const alias = step.Alias ?? null;
  const index = step["Index Name"] ?? null;

  const named =
    relation !== null && alias !== null && alias !== relation ? `${relation} ${alias}` : relation;

  if (index === null) {
    return named;
  }

  return named === null ? index : `${named} using ${index}`;
};

const actualOf = (step: PlanStep) => {
  const {
    "Actual Loops": loops,
    "Actual Rows": rows,
    "Actual Startup Time": startupMs,
    "Actual Total Time": totalMs,
  } = step;

  return loops === undefined ||
    rows === undefined ||
    startupMs === undefined ||
    totalMs === undefined
    ? null
    : { loops, rows, startupMs, totalMs };
};

const nodeOf = (step: PlanStep, depth: number) =>
  ({
    actual: actualOf(step),
    depth,
    details: Object.entries(detailsSchema.parse(step)).flatMap(([name, value]) =>
      value === null || OWN_FIELDS.has(name) ? [] : [{ name, value }],
    ),
    nodeType: step["Node Type"],
    planRows: step["Plan Rows"],
    planWidth: step["Plan Width"],
    relation: relationOf(step),
    startupCost: step["Startup Cost"],
    totalCost: step["Total Cost"],
  }) satisfies PlanNode;

/** Postgres's `EXPLAIN (FORMAT JSON)` as the steps in order, each followed by its children. */
export const planOf = (json: string, analyzed: boolean) => {
  const [explained] = explainedSchema.parse(jsonFromText(json));
  const nodes: PlanNode[] = [];
  const pending = explained ? [{ depth: 0, step: explained.Plan }] : [];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    nodes.push(nodeOf(next.step, next.depth));
    const depth = next.depth + 1;
    pending.push(
      ...(next.step.Plans ?? [])
        .toReversed()
        .map((child) => ({ depth, step: planStepSchema.parse(child) })),
    );
  }

  return {
    analyzed,
    executionMs: explained?.["Execution Time"] ?? null,
    nodes,
    planningMs: explained?.["Planning Time"] ?? null,
  };
};
