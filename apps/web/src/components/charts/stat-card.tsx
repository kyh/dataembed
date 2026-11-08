import type { ReactNode } from "react";
import { cn } from "cn";
import { Skeleton } from "@repo/ui/components/skeleton";

/** A number with its label, boxed; a skeleton while `value` is null (still loading). */
export const StatCard = ({
  className,
  label,
  value,
}: {
  className?: string;
  label: string;
  value: ReactNode | null;
}) => (
  <div className={cn("flex flex-col gap-1 rounded-lg border p-3", className)}>
    <span className="text-xs text-muted-foreground">{label}</span>
    {value === null ? (
      <Skeleton className="h-7 w-20" />
    ) : (
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
    )}
  </div>
);
