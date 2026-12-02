"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "cn";

const Switch = ({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & { size?: "sm" | "default" }) => (
  <SwitchPrimitive.Root
    data-slot="switch"
    data-size={size}
    className={cn(
      "peer group/switch relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ease-enter outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-invalid:ring-2 aria-invalid:ring-destructive/40 data-[size=default]:h-4.5 data-[size=default]:w-7.5 data-[size=sm]:h-4 data-[size=sm]:w-6.5 data-checked:bg-primary data-unchecked:bg-input data-disabled:cursor-not-allowed data-disabled:opacity-45",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      data-slot="switch-thumb"
      className="pointer-events-none block rounded-full bg-white data-checked:bg-primary-foreground shadow-[0_1px_2px_oklch(0%_0_0/20%),0_0_0_0.5px_oklch(0%_0_0/6%)] transition-transform duration-150 ease-standard group-data-[size=default]/switch:size-3.5 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-3 group-data-[size=sm]/switch:data-checked:translate-x-2.5 data-unchecked:translate-x-0 dark:shadow-none dark:data-unchecked:bg-muted-foreground"
    />
  </SwitchPrimitive.Root>
);

export { Switch };
