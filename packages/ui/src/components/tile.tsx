import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "cn";

/** A tile's look, for an element that can't take `render`, such as a plugin's `Link`. */
const tileVariants = ({ className }: { className?: string } = {}) =>
  cn(
    "group/tile flex rounded-card bg-card text-card-foreground shadow-(--edge) outline-none transition-shadow duration-160 focus-visible:ring-2 focus-visible:ring-ring/50 [a]:hover:shadow-(--edge-hover)",
    className,
  );

/**
 * A white card on a hairline edge, for a grid of things to open (an object, a step, a record)
 * or a list of them. As a link it lifts on hover.
 */
const Tile = ({ className, render, ...props }: useRender.ComponentProps<"div">) =>
  useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className: tileVariants({ className }) }, props),
    render,
    state: { slot: "tile" },
  });

export { Tile, tileVariants };
