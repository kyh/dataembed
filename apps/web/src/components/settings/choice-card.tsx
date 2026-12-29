import { cn } from "cn";
import type { ComponentProps } from "react";

/** One of a few looks to pick from: a preview over its name. */
export const ChoiceCard = ({
  chosen,
  ...props
}: Omit<ComponentProps<"button">, "aria-pressed" | "className" | "type"> & { chosen: boolean }) => (
  <button
    type="button"
    aria-pressed={chosen}
    className={cn(
      "flex size-full flex-col gap-3 rounded-card border p-3 text-start outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50",
      chosen && "border-foreground/25 bg-fill-selected hover:bg-fill-selected",
    )}
    {...props}
  />
);
