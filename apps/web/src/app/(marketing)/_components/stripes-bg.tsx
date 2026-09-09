import type { VariantProps } from "class-variance-authority";
import React from "react";
import { cva } from "class-variance-authority";

const stripesBGVariants = cva("pointer-events-none", {
  compoundVariants: [
    {
      className: "bg-base-vertical-stripes",
      direction: "vertical",
      variant: "base",
    },
    {
      className: "bg-base-horizontal-stripes",
      direction: "horizontal",
      variant: "base",
    },
    {
      className: "bg-accent-vertical-stripes",
      direction: "vertical",
      variant: "accent",
    },
    {
      className: "bg-accent-horizontal-stripes",
      direction: "horizontal",
      variant: "accent",
    },
    {
      className: "bg-pink-vertical-stripes",
      direction: "vertical",
      variant: "pink",
    },
    {
      className: "bg-pink-horizontal-stripes",
      direction: "horizontal",
      variant: "pink",
    },
    {
      className: "bg-light-vertical-stripes",
      direction: "vertical",
      variant: "light",
    },
    {
      className: "bg-light-horizontal-stripes",
      direction: "horizontal",
      variant: "light",
    },
  ],
  defaultVariants: {
    direction: "vertical",
    variant: "base",
  },
  variants: {
    direction: {
      horizontal: "",
      vertical: "",
    },
    variant: {
      accent: "",
      base: "",
      light: "",
      pink: "",
    },
  },
});

type StripesBGProps = {
  className?: string;
} & React.HTMLAttributes<HTMLDivElement> &
  VariantProps<typeof stripesBGVariants>;

export const StripesBG = ({
  className = "",
  variant = "base",
  direction = "vertical",
  ...rest
}: StripesBGProps) => {
  const bgClass = stripesBGVariants({ direction, variant });

  return <div {...rest} aria-hidden="true" className={`${bgClass} ${className}`} />;
};
