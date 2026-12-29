import { cn } from "cn";
import type { ComponentProps } from "react";

/** A button that reads as the text it sits in, where a page's link would be. */
export const TextButton = ({ className, ...props }: ComponentProps<"button">) => (
  <button
    type="button"
    className={cn("inline-flex items-center gap-1 text-start", className)}
    {...props}
  />
);
