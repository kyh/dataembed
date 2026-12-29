import { INLINE_FIELD } from "@repo/ui/lib/inline-field";
import { cn } from "cn";
import * as React from "react";

const Textarea = ({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"textarea"> & { variant?: "default" | "cell" | "code" | "inline" }) => (
  <textarea
    data-slot="textarea"
    className={cn(
      variant === "inline"
        ? [INLINE_FIELD, "field-sizing-content"]
        : "flex field-sizing-content min-h-16 w-full rounded-lg bg-field shadow-(--edge) transition-shadow duration-140 outline-none hover:shadow-(--edge-hover) px-2.5 py-1.75 text-base placeholder:text-subtle-foreground focus-visible:shadow-(--edge-focus) disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:shadow-(--edge-invalid) md:text-(length:--ui-text)",
      variant === "code" && "font-mono",
      variant === "cell" &&
        "rounded-none border-0 shadow-none focus-visible:ring-1 focus-visible:ring-ring",
      className,
    )}
    {...props}
  />
);

export { Textarea };
