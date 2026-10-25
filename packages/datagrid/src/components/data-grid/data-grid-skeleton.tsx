import type * as React from "react";

import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

/**
 * Placeholder for a whole grid view before its columns are known (e.g. while the object's
 * attributes load). Once columns exist, render `DataGrid` with `isLoading` instead.
 */
export const DataGridSkeleton = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="data-grid-skeleton"
    className={cn("flex h-full w-full flex-col gap-4", className)}
    {...props}
  />
);

interface DataGridSkeletonToolbarProps extends React.ComponentProps<"div"> {
  /** Number of placeholder buttons. */
  actionCount?: number;
  align?: "center" | "end" | "start";
}

export const DataGridSkeletonToolbar = ({
  actionCount = 4,
  align = "end",
  className,
  ...props
}: DataGridSkeletonToolbarProps) => (
  <div
    data-slot="data-grid-skeleton-toolbar"
    className={cn(
      "flex items-center gap-2",
      {
        "justify-center": align === "center",
        "justify-end": align === "end",
        "justify-start": align === "start",
      },
      className,
    )}
    {...props}
  >
    {Array.from({ length: actionCount }, (_, index) => (
      <Skeleton key={index} className="h-8 w-20 shrink-0 rounded-md" />
    ))}
  </div>
);

export const DataGridSkeletonGrid = ({ className, ...props }: React.ComponentProps<"div">) => (
  <Skeleton
    data-slot="data-grid-skeleton-grid"
    className={cn("min-h-60 flex-1", className)}
    {...props}
  />
);
