import type { ReadState } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";
import type { ReactNode } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";

/** A read's value with its label (and its change, when given), boxed: a skeleton while it reads, or why it can't show. */
export const StatCard = <T,>({
  renderChange,
  className,
  label,
  show,
  state,
}: {
  /** Beside the value: its change from the period before. */
  renderChange?: (value: T) => ReactNode;
  className?: string;
  label: string;
  show: (value: T) => string;
  state: ReadState<T>;
}) => (
  <div className={cn("flex flex-col gap-1 rounded-card border bg-fill-hover p-3", className)}>
    <span className="text-xs text-muted-foreground">{label}</span>
    {state.kind === "ready" ? (
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold tabular-nums">{show(state.data)}</span>
        {renderChange?.(state.data)}
      </span>
    ) : (
      <ReadFallback read={state} loading={<Skeleton className="h-7 w-20" />} />
    )}
  </div>
);
