"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import * as React from "react";

const labelVariants = cva(
  "flex items-center gap-2 text-(length:--ui-text) leading-none select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        default: "font-medium",
        option: "font-normal",
      },
    },
  },
);

const Label = ({
  className,
  variant,
  ...props
}: React.ComponentProps<"label"> & VariantProps<typeof labelVariants>) => (
  // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- a bare primitive; callers pass htmlFor or nest the control
  <label data-slot="label" className={cn(labelVariants({ variant }), className)} {...props} />
);

export { Label };
