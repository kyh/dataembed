"use client";

import { cn } from "cn";
import * as React from "react";

const Label = ({ className, ...props }: React.ComponentProps<"label">) => (
  // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- a bare primitive; callers pass htmlFor or nest the control
  <label
    data-slot="label"
    className={cn(
      "flex items-center gap-2 text-(length:--ui-text) leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
      className,
    )}
    {...props}
  />
);

export { Label };
