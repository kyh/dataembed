import type { VariantProps } from "class-variance-authority";
import React from "react";
import Link from "next/link";
import { cva } from "class-variance-authority";

const textVariants = cva("", {
  variants: {
    variant: {
      display6XL: "text-4xl sm:text-7xl md:text-9xl lg:text-[12rem]",
      display5XL: "text-4xl sm:text-7xl md:text-8xl lg:text-[10rem]",
      display4XL: "text-4xl sm:text-7xl md:text-8xl lg:text-9xl",
      display3XL: "text-5xl sm:text-6xl md:text-7xl lg:text-8xl",
      display2XL: "text-5xl sm:text-5xl md:text-6xl lg:text-7xl",
      displayXL: "text-4xl sm:text-4xl md:text-5xl lg:text-6xl",
      displayLG: "text-3xl sm:text-3xl md:text-4xl lg:text-5xl",
      displayMD: "text-2xl sm:text-2xl md:text-3xl lg:text-4xl",
      displaySM: "text-lg sm:text-xl md:text-2xl lg:text-3xl",
      displayXS: "text-base sm:text-lg md:text-xl lg:text-2xl",
      textXL: "text-lg sm:text-xl md:text-2xl",
      textLG: "text-base sm:text-lg md:text-xl",
      textBase: "text-base",
      textSM: "text-sm",
      textXS: "text-xs",
    },
  },
  defaultVariants: {
    variant: "textBase",
  },
});

type TextProps = {
  tag?:
    | "a"
    | "p"
    | "em"
    | "span"
    | "small"
    | "strong"
    | "blockquote"
    | "h1"
    | "h2"
    | "h3"
    | "h4"
    | "h5"
    | "h6";
  id?: string;
  rel?: string;
  style?: React.CSSProperties;
  target?: string;
  href?: string;
  title?: string;
  className?: string;
  ariaLabel?: string;
  children: React.ReactNode;
  [key: string]: unknown; // For other HTML attributes
} & VariantProps<typeof textVariants>;

export const Text = ({
  tag: Tag = "p",
  className = "",
  variant = "textBase",
  href,
  children,
  ...rest
}: TextProps) => {
  // Combine base classes with any additional custom classes
  const combinedClasses = `${textVariants({ variant })} ${className}`.trim();

  // If it's a link and we have an href, render as Link
  if (Tag === "a" && href) {
    return (
      <Link href={href} className={combinedClasses} {...rest}>
        {children}
      </Link>
    );
  }

  // Render as regular element
  return (
    <Tag className={combinedClasses} {...rest}>
      {children}
    </Tag>
  );
};
