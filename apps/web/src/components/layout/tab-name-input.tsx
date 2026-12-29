import { cn } from "cn";
import type { ComponentProps } from "react";

/** Where a tab is renamed: it takes the tab's place, at the tab's height. */
export const TabNameInput = ({ className, ...props }: ComponentProps<"input">) => (
  <input
    className={cn(
      "h-6.5 rounded-(--control-radius) bg-field px-2 text-(length:--ui-text) font-medium shadow-(--edge-focus) outline-none",
      className,
    )}
    {...props}
  />
);
