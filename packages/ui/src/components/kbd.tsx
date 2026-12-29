import { cn } from "cn";

const Kbd = ({ className, ...props }: React.ComponentProps<"kbd">) => (
  <kbd
    data-slot="kbd"
    className={cn(
      "pointer-events-none inline-flex h-4.5 w-fit min-w-4.5 items-center justify-center gap-0.75 rounded-[4px] bg-current/7 px-1 font-sans text-[11px] leading-none font-medium text-subtle-foreground shadow-[inset_0_0_0_0.5px_color-mix(in_oklab,currentColor_10%,transparent)] select-none in-data-[slot=tooltip-content]:bg-current/15 in-data-[slot=tooltip-content]:text-background/75 in-data-[slot=tooltip-content]:shadow-none [&_svg:not([class*='size-'])]:size-3",
      className,
    )}
    {...props}
  />
);

export { Kbd };
