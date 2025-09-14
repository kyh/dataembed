import React from "react";

type StripesBGProps = {
  className?: string;
  variant?: "base" | "accent" | "pink" | "light";
  direction?: "vertical" | "horizontal";
} & React.HTMLAttributes<HTMLDivElement>;

export const StripesBG = ({
  className = "",
  variant = "base",
  direction = "vertical",
  ...rest
}: StripesBGProps) => {
  const variantClass = {
    base: {
      vertical: "bg-base-vertical-stripes",
      horizontal: "bg-base-horizontal-stripes",
    },
    accent: {
      vertical: "bg-accent-vertical-stripes",
      horizontal: "bg-accent-horizontal-stripes",
    },
    pink: {
      vertical: "bg-pink-vertical-stripes",
      horizontal: "bg-pink-horizontal-stripes",
    },
    light: {
      vertical: "bg-light-vertical-stripes",
      horizontal: "bg-light-horizontal-stripes",
    },
  };

  const bgClass = variantClass[variant]?.[direction] ?? "";

  return (
    <div
      {...rest}
      aria-hidden="true"
      className={`pointer-events-none ${bgClass} ${className}`}
    ></div>
  );
};
