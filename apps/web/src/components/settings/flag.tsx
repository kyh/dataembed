import { cn } from "cn";
import type { ReactNode } from "react";

/** A small flag beside a name: what holds for an object, a field or a data source. */
export const Flag = ({
  children,
  title,
  tone = "muted",
}: {
  children: ReactNode;
  title?: string;
  tone?: "muted" | "warn";
}) => (
  <span
    title={title}
    className={cn(
      "inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium",
      tone === "warn"
        ? "border-amber-500/40 text-amber-700 dark:text-amber-300"
        : "text-muted-foreground",
    )}
  >
    {children}
  </span>
);
