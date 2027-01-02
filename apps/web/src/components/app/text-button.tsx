import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type { ComponentProps } from "react";

const textButtonVariants = cva("inline-flex items-center gap-1 text-start", {
  defaultVariants: { variant: "plain" },
  variants: {
    variant: {
      plain: "",
      prompt:
        "rounded-sm text-sm underline decoration-border underline-offset-4 transition-colors duration-90 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
    },
  },
});

/** A button that reads as the text it sits in, where a page's link would be; `prompt` is one of a list. */
export const TextButton = ({
  className,
  variant,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof textButtonVariants>) => (
  <button type="button" className={cn(textButtonVariants({ variant }), className)} {...props} />
);
