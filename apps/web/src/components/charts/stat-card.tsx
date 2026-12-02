import type { ReadState } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

import { ReadFallback } from "#/components/app/read-fallback.tsx";

/** A read's value with its label, boxed: a skeleton while it reads, or why it can't show. */
export const StatCard = <T,>({
  className,
  label,
  show,
  state,
}: {
  className?: string;
  label: string;
  show: (value: T) => string;
  state: ReadState<T>;
}) => (
  <div className={cn("flex flex-col gap-1 rounded-card border bg-fill-hover p-3", className)}>
    <span className="text-xs text-muted-foreground">{label}</span>
    {state.kind === "ready" ? (
      <span className="text-2xl font-semibold tabular-nums">{show(state.data)}</span>
    ) : (
      <ReadFallback read={state} loading={<Skeleton className="h-7 w-20" />} />
    )}
  </div>
);
