import type { HTMLAttributes } from "react";
import { cn } from "cn";

const STRIPES = {
  accent: "bg-accent-vertical-stripes",
  base: "bg-base-vertical-stripes",
  light: "bg-light-vertical-stripes",
} as const;

export type Stripes = keyof typeof STRIPES;

type StripesBGProps = {
  variant: Stripes;
} & HTMLAttributes<HTMLDivElement>;

export const StripesBG = ({ className, variant, ...rest }: StripesBGProps) => (
  <div
    {...rest}
    aria-hidden="true"
    className={cn("pointer-events-none", STRIPES[variant], className)}
  />
);
