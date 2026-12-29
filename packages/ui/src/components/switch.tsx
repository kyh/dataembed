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
      "peer group/switch relative inline-flex shrink-0 items-center rounded-full bg-foreground/14 p-0.5 [--switch-h:1.25rem] [--switch-w:2rem] h-(--switch-h) w-(--switch-w) transition-colors duration-200 outline-none after:absolute after:-inset-x-3 after:-inset-y-2 hover:bg-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-invalid:ring-2 aria-invalid:ring-destructive/40 data-[size=sm]:[--switch-h:1rem] data-[size=sm]:[--switch-w:1.625rem] data-checked:bg-primary data-checked:hover:bg-primary/90 data-disabled:cursor-not-allowed data-disabled:opacity-50 touch:[--switch-h:1.5rem] touch:[--switch-w:2.5rem] touch:data-[size=sm]:[--switch-h:1.25rem] touch:data-[size=sm]:[--switch-w:2.125rem]",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      data-slot="switch-thumb"
      className="pointer-events-none block h-[calc(var(--switch-h)-0.25rem)] w-[calc(var(--switch-h)-0.25rem)] rounded-full bg-white shadow-[0_1px_2px_oklch(0%_0_0/18%),0_0_0_0.5px_oklch(0%_0_0/4%)] transition-[translate,width] duration-260 ease-enter group-active/switch:w-[calc(var(--switch-h)+0.0625rem)] data-checked:translate-x-[calc(var(--switch-w)-var(--switch-h))] group-active/switch:data-checked:translate-x-[calc(var(--switch-w)-var(--switch-h)-0.3125rem)] dark:data-checked:bg-primary-foreground"
    />
  </SwitchPrimitive.Root>
);

export { Switch };
