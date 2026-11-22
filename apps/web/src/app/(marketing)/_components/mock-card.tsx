import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * A still of the product on a shader panel. Decorative, since the section's text says the same,
 * so hidden from assistive technology.
 */
export const MockCard = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div
    aria-hidden="true"
    className={cn("bg-background relative flex w-72 flex-col rounded-xl p-5", className)}
  >
    {children}
  </div>
);

/** A small rounded label inside a mock card. */
export const MockChip = ({ className, children }: { className?: string; children: ReactNode }) => (
  <span
    className={cn(
      "bg-muted text-foreground flex h-6 items-center rounded-full px-2 text-xs",
      className,
    )}
  >
    {children}
  </span>
);
