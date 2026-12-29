import { cn } from "cn";
import * as React from "react";

const Textarea = ({ className, ...props }: React.ComponentProps<"textarea">) => (
  <textarea
    data-slot="textarea"
    className={cn(
      "flex field-sizing-content min-h-16 w-full rounded-lg bg-field shadow-(--edge) transition-shadow duration-140 outline-none hover:shadow-(--edge-hover) px-2.5 py-1.75 text-base placeholder:text-subtle-foreground focus-visible:shadow-(--edge-focus) disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:shadow-(--edge-invalid) md:text-(length:--ui-text)",
      className,
    )}
    {...props}
  />
);

export { Textarea };
