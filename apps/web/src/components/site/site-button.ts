import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { cn } from "cn";

const siteButtonClasses = cva(
  "inline-flex items-center justify-center gap-2 text-center font-medium whitespace-nowrap transition duration-200 ease-out focus-visible:ring-3 focus-visible:ring-foreground/20 focus-visible:outline-none active:scale-98",
  {
    defaultVariants: {
      size: "sm",
      variant: "default",
    },
    variants: {
      size: {
        sm: "h-9 rounded-lg px-4 text-sm",
        xs: "h-8 rounded-md px-3.5 text-xs",
      },
      variant: {
        card: "bg-card text-foreground hover:bg-background",
        default: "bg-foreground text-background hover:bg-foreground/85",
        muted: "bg-muted text-foreground hover:bg-border",
      },
    },
  },
);

/**
 * The site's buttons, for links and buttons alike: merged, so a caller's class (`hidden`, a
 * width) beats the base's.
 */
export const siteButtonVariants = (props?: Parameters<typeof siteButtonClasses>[0]) =>
  cn(siteButtonClasses(props));

export type SiteButtonStyle = VariantProps<typeof siteButtonClasses>;
