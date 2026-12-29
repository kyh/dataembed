"use client";

import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { cn } from "cn";

/** A `null` value is indeterminate: a pulsing third of the track. */
const Progress = ({ children, className, ...props }: ProgressPrimitive.Root.Props) => (
  <ProgressPrimitive.Root
    data-slot="progress"
    className={cn("flex flex-wrap gap-3", className)}
    {...props}
  >
    {children}
    <ProgressPrimitive.Track
      data-slot="progress-track"
      className="relative flex h-1.5 w-full items-center overflow-x-hidden rounded-full bg-fill-selected"
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full rounded-full bg-primary transition-[width] duration-300 ease-enter data-indeterminate:w-1/3 data-indeterminate:animate-pulse data-indeterminate:bg-primary/60"
      />
    </ProgressPrimitive.Track>
  </ProgressPrimitive.Root>
);

const ProgressLabel = ({
  className,
  variant = "default",
  ...props
}: ProgressPrimitive.Label.Props & { variant?: "default" | "plain" }) => (
  <ProgressPrimitive.Label
    data-slot="progress-label"
    className={cn("text-sm", variant === "default" && "font-medium", className)}
    {...props}
  />
);

export { Progress, ProgressLabel };
