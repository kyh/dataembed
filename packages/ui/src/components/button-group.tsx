import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "cn";
import type * as React from "react";

/** Buttons and labels joined into one control, as shadcn's button group: shared edges, one outline. */
const ButtonGroup = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="button-group"
    className={cn(
      "flex w-fit items-stretch *:focus-visible:relative *:focus-visible:z-10 [&>*:not(:first-child)]:rounded-s-none [&>*:not(:first-child)]:border-s-0 [&>*:not(:last-child)]:rounded-e-none",
      className,
    )}
    {...props}
  />
);

/** A group's label: what the button beside it sets ("Sort by" before the field). */
const ButtonGroupText = ({ className, render, ...props }: useRender.ComponentProps<"div">) =>
  useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "flex items-center gap-1.5 rounded-md border bg-background px-2.5 text-(length:--ui-text) text-muted-foreground shadow-xs [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-3.5",
          className,
        ),
      },
      props,
    ),
    render,
    state: { slot: "button-group-text" },
  });

export { ButtonGroup, ButtonGroupText };
