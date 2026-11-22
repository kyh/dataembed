"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";

import type { AiUsage } from "@repo/contract/ai/ai-schema";
import { AI_USAGE_KINDS } from "@repo/contract/ai/ai-schema";
import { pluralize } from "@repo/contract/text";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

type UsageKind = AiUsage["byKind"][number]["kind"];

const KIND_LABELS = {
  automation: "Automations",
  fill: "AI fills",
  filter: "Ask AI filters",
  import: "Web imports",
  sql: "SQL console",
  thread: "Copilot threads",
} as const satisfies Record<UsageKind, string>;

const usd = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });

const dollars = (cents: number) => usd.format(cents / 100);

/** This calendar month's AI spend, in total and by kind: what every member may see. */
export const UsagePanel = () => {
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
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {AI_USAGE_KINDS.map((kind) => {
          const used = data.byKind.find((entry) => entry.kind === kind);

          return (
            <div key={kind} className="flex flex-col gap-0.5 rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{KIND_LABELS[kind]}</dt>
              <dd className="font-medium tabular-nums">{dollars(used?.costCents ?? 0)}</dd>
              <dd className="text-xs text-muted-foreground">
                {pluralize(used?.sessions ?? 0, "session")}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};
