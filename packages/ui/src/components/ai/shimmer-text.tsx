import type { ComponentProps } from "react";
import { cn } from "cn";

/**
 * Text with a light sweeping across it: the "working on it" signal for a running step or cell.
 * Inherits its color and typography; under reduced motion it renders as plain text.
 */
export const ShimmerText = ({ className, ...props }: ComponentProps<"span">) => (
  <span data-slot="shimmer-text" className={cn("shimmer", className)} {...props} />
);
