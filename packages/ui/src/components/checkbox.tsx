"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { cn } from "cn";

const Checkbox = ({
  className,
  variant = "default",
  ...props
}: CheckboxPrimitive.Root.Props & { variant?: "default" | "cell" | "row" }) => (
  <CheckboxPrimitive.Root
    data-slot="checkbox"
    className={cn(
      "peer relative flex size-4 shrink-0 items-center justify-center rounded border border-foreground/30 transition-[background-color,border-color,scale] duration-160 ease-enter hover:border-foreground/45 outline-none not-data-disabled:active:scale-90 group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary dark:data-indeterminate:bg-primary",
      variant === "cell" && "border-primary",
      variant === "row" &&
        "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-checked:opacity-100",
      className,
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator
      data-slot="checkbox-indicator"
      render={
        <svg
          viewBox="0 0 16 16"
          className="size-4 fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round] *:transition-[stroke-dashoffset] *:duration-260 *:ease-enter *:[stroke-dasharray:1] *:starting:[stroke-dashoffset:1]"
        />
      }
    >
      <path d="M4 8.5 6.75 11.25 12 5" pathLength={1} className="in-data-indeterminate:hidden" />
      <path d="M4.5 8h7" pathLength={1} className="hidden in-data-indeterminate:block" />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
);

export { Checkbox };
