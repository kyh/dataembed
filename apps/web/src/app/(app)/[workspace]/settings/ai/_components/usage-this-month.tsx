"use client";

import type { AiUsage } from "@repo/contract/ai/ai-schema";
import { AI_FEATURES } from "@repo/contract/ai/ai-schema";
import { pluralize } from "@repo/contract/text";
import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";
import { useSuspenseQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

type UsageFeature = AiUsage["byFeature"][number]["feature"];

const FEATURES = {
  automation: { label: "Automations", unit: "run" },
  fill: { label: "AI fills", unit: "fill" },
  filter: { label: "Ask AI filters", unit: "filter" },
  find_records: { label: "Web finds", unit: "find" },
  sql_complete: { label: "SQL completions", unit: "suggestion" },
  sql_edit: { label: "SQL edits", unit: "edit" },
  sql_fix: { label: "SQL fixes", unit: "fix" },
  thread: { label: "Copilot threads", unit: "thread" },
} as const satisfies Record<UsageFeature, { label: string; unit: string }>;

const usd = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });

const dollars = (cents: number) => usd.format(cents / 100);

/** This calendar month's AI spend, in total and by feature: what every member may see. */
export const UsageThisMonth = () => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(orpc.ai.usage.queryOptions({ input: { workspace } }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-2xl font-semibold tabular-nums">{dollars(data.totalCents)}</span>
        <span className="text-xs text-muted-foreground">
          Since {formatPinnedDate(data.from)} (UTC)
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {AI_FEATURES.map((feature) => {
          const used = data.byFeature.find((entry) => entry.feature === feature);
          const { label, unit } = FEATURES[feature];

          return (
            <div
              key={feature}
              className="flex flex-col gap-0.5 rounded-card border bg-fill-hover p-3"
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{dollars(used?.costCents ?? 0)}</dd>
              <dd className="text-xs text-muted-foreground">{pluralize(used?.uses ?? 0, unit)}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};
