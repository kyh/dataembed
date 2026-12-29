import { cn } from "cn";

const Kbd = ({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"kbd"> & { variant?: "default" | "inherit" }) => (
  <kbd
    data-slot="kbd"
    className={cn(
      "pointer-events-none inline-flex h-4.5 w-fit min-w-4.5 items-center justify-center gap-0.75 rounded bg-current/7 px-1 font-sans text-2xs leading-none font-medium text-subtle-foreground shadow-[inset_0_0_0_0.5px_color-mix(in_oklab,currentColor_10%,transparent)] select-none in-data-[slot=tooltip-content]:bg-current/15 in-data-[slot=tooltip-content]:text-background/75 in-data-[slot=tooltip-content]:shadow-none [&_svg:not([class*='size-'])]:size-3",
      variant === "inherit" && "bg-transparent text-inherit opacity-75",
      className,
    )}
    {...props}
  />
);

export { Kbd };
