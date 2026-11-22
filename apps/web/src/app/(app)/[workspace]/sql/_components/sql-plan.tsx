"use client";

import { cn } from "cn";

import type { PlanNode, SqlExplainResult } from "@repo/contract/sql/sql-schema";
import { formatCount, pluralize } from "@repo/contract/text";

const costText = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

const msText = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

const MISESTIMATE = 10;

const misestimated = ({ actual, planRows }: PlanNode) =>
  actual !== null &&
  actual.loops > 0 &&
  Math.max(actual.rows, 1) / Math.max(planRows, 1) >= MISESTIMATE;

const underestimated = ({ actual, planRows }: PlanNode) =>
  actual !== null && Math.max(planRows, 1) / Math.max(actual.rows, 1) >= MISESTIMATE;

const shareOf = (node: PlanNode, root: PlanNode) => {
  if (node.actual !== null && root.actual !== null && root.actual.totalMs > 0) {
    return (node.actual.totalMs * node.actual.loops) / (root.actual.totalMs * root.actual.loops);
  }

  return root.totalCost > 0 ? node.totalCost / root.totalCost : 0;
};

const Step = ({ node, root }: { node: PlanNode; root: PlanNode }) => {
  const share = Math.min(1, Math.max(0, shareOf(node, root)));
  const off = misestimated(node) || underestimated(node);

  return (
    <li
      className="flex flex-col gap-0.5 py-1.5"
      style={{ paddingInlineStart: `${node.depth * 1.25}rem` }}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium">{node.nodeType}</span>
        {node.relation === null ? null : (
          <span className="font-mono text-xs text-muted-foreground">{node.relation}</span>
        )}
        <span className="ms-auto flex flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground tabular-nums">
          <span title="Startup and total cost, in the planner's units">
            cost {costText.format(node.startupCost)}..{costText.format(node.totalCost)}
          </span>
          <span className={cn(off && "font-medium text-amber-600 dark:text-amber-400")}>
            {node.actual === null
              ? `${pluralize(node.planRows, "row")} est.`
              : `${formatCount(node.actual.rows)} of ${formatCount(node.planRows)} est. rows`}
          </span>
          {node.actual === null ? null : (
            <span>
              {msText.format(node.actual.totalMs)} ms
              {node.actual.loops > 1 ? ` × ${formatCount(node.actual.loops)} loops` : ""}
            </span>
          )}
        </span>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className="h-full rounded-full bg-primary/60"
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
      {node.details.length === 0 ? null : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 font-mono text-xs text-muted-foreground">
          {node.details.map(({ name, value }) => (
            <div key={name} className="contents">
              <dt>{name}:</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
};

/**
 * A plan as a tree, each step indented under its parent with its cost, its estimated rows and,
 * analyzed, the rows and time it took; a bar shows its share of the whole, and an estimate ten
 * times off shows in amber.
 */
export const SqlPlan = ({ plan, sourceName }: { plan: SqlExplainResult; sourceName: string }) => {
  const [root] = plan.nodes;

  if (!root) {
    return <p className="px-4 text-sm text-muted-foreground">Postgres answered no plan.</p>;
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
      <p className="pb-1 text-xs text-muted-foreground">
        {plan.analyzed ? "Plan, as it ran" : "Plan, estimated"} · {sourceName}
        {plan.planningMs === null ? "" : ` · planning ${msText.format(plan.planningMs)} ms`}
        {plan.executionMs === null ? "" : ` · execution ${msText.format(plan.executionMs)} ms`}
      </p>
      <ol aria-label="Plan" className="divide-y text-sm">
        {plan.nodes.map((node, index) => (
          <Step key={index} node={node} root={root} />
        ))}
      </ol>
    </div>
  );
};
