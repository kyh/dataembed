import { cn } from "cn";
import type { ComponentProps } from "react";

/** A list's row that opens what it names: a line, and a quieter one under it. */
export const RowButton = ({ className, ...props }: ComponentProps<"button">) => (
  <button
    type="button"
    className={cn(
      "flex min-w-0 flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
      className,
    )}
    {...props}
  />
);
