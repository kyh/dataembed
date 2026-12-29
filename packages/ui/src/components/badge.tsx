import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1.25 overflow-hidden rounded-sm px-1.75 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.25 has-data-[icon=inline-start]:pl-1.25 [&>svg]:pointer-events-none [&>svg]:size-3.25!",
  {
    defaultVariants: {
      variant: "default",
    },
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        destructive:
          "bg-destructive/9 text-destructive dark:bg-destructive/17 [a]:hover:bg-destructive/20",
        ghost: "hover:bg-fill-hover hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        outline:
          "text-muted-foreground shadow-[inset_0_0_0_0.5px_var(--input)] [a]:hover:bg-fill-hover [a]:hover:text-foreground",
        secondary: "bg-fill-selected text-muted-foreground [a]:hover:bg-fill-strong",
      },
    },
  },
);

const Badge = ({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) =>
  useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  });

export { Badge, badgeVariants };
