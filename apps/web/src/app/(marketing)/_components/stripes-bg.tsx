import type { VariantProps } from "class-variance-authority";
import React from "react";
import { cva } from "class-variance-authority";

const stripesBGVariants = cva("pointer-events-none", {
  variants: {
    variant: {
      base: "",
      accent: "",
      pink: "",
      light: "",
    },
    direction: {
      vertical: "",
      horizontal: "",
    },
  },
  compoundVariants: [
    {
      variant: "base",
      direction: "vertical",
      className: "bg-base-vertical-stripes",
    },
    {
      variant: "base",
      direction: "horizontal",
      className: "bg-base-horizontal-stripes",
    },
    {
      variant: "accent",
      direction: "vertical",
      className: "bg-accent-vertical-stripes",
    },
    {
      variant: "accent",
      direction: "horizontal",
      className: "bg-accent-horizontal-stripes",
    },
    {
      variant: "pink",
      direction: "vertical",
      className: "bg-pink-vertical-stripes",
    },
    {
      variant: "pink",
      direction: "horizontal",
      className: "bg-pink-horizontal-stripes",
    },
    {
      variant: "light",
      direction: "vertical",
      className: "bg-light-vertical-stripes",
    },
    {
      variant: "light",
      direction: "horizontal",
      className: "bg-light-horizontal-stripes",
    },
  ],
  defaultVariants: {
    variant: "base",
    direction: "vertical",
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
  const bgClass = stripesBGVariants({ variant, direction });

  return (
    <div
      {...rest}
      aria-hidden="true"
      className={`${bgClass} ${className}`}
    ></div>
  );
};
