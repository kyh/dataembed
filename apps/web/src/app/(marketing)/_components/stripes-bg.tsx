import type { HTMLAttributes } from "react";
import { cn } from "cn";

const STRIPES = {
  base: "bg-base-vertical-stripes",
  light: "bg-light-vertical-stripes",
} as const;

type StripesBGProps = {
  variant: keyof typeof STRIPES;
} & HTMLAttributes<HTMLDivElement>;

export const StripesBG = ({ className, variant, ...rest }: StripesBGProps) => (
  <div
    {...rest}
    aria-hidden="true"
    className={cn("pointer-events-none", STRIPES[variant], className)}
  />
);
