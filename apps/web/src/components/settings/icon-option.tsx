import { Icon } from "@repo/ui/components/icon";
import { cn } from "cn";
import type { ComponentProps } from "react";

/** One icon of a picker's grid. */
export const IconOption = ({
  name,
  onSelect,
  selected,
}: {
  name: ComponentProps<typeof Icon>["name"];
  onSelect: () => void;
  selected: boolean;
}) => (
  <button
    type="button"
    aria-pressed={selected}
    aria-label={name}
    title={name}
    onClick={onSelect}
    className={cn(
      "flex size-8 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50",
      selected && "bg-accent text-accent-foreground ring-1 ring-ring/40",
    )}
  >
    <Icon name={name} className="size-4" />
  </button>
);
