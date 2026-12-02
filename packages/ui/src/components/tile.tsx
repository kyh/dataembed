import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "cn";
import type * as React from "react";

/** A tile's look, for an element that can't take `render`, such as a plugin's `Link`. */
const tileVariants = ({ className }: { className?: string } = {}) =>
  cn(
    "group/tile flex rounded-card border bg-fill-hover text-card-foreground outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 [a]:hover:border-input [a]:hover:bg-fill-selected",
    className,
  );

/**
 * A white card with a hairline border, for a grid of things to open (an object, a step, a record)
 * or a list of them. As a link it lifts on hover.
 */
const Tile = ({ className, render, ...props }: useRender.ComponentProps<"div">) =>
  useRender({
    defaultTagName: "div",
    props: mergeProps<"div">({ className: tileVariants({ className }) }, props),
    render,
    state: { slot: "tile" },
  });

/** A tile's icon, in a small bordered square. */
const TileIcon = ({ className, ...props }: React.ComponentProps<"span">) => (
  <span
    data-slot="tile-icon"
    className={cn(
      "flex size-8 shrink-0 items-center justify-center rounded-lg bg-fill-selected text-muted-foreground [&_svg]:size-4",
      className,
    )}
    {...props}
  />
);

export { Tile, TileIcon, tileVariants };
