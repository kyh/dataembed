import { cn } from "cn";
import * as React from "react";

const Textarea = ({ className, ...props }: React.ComponentProps<"textarea">) => (
  <textarea
    data-slot="textarea"
    className={cn(
      "flex field-sizing-content min-h-16 w-full rounded-md border border-input bg-field px-2.5 py-2 text-base transition-[color,border-color,box-shadow] duration-150 outline-none placeholder:text-subtle-foreground hover:border-foreground/25 focus-visible:border-foreground/25 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-(length:--ui-text) dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
      className,
    )}
    {...props}
  />
);

export { Textarea };
