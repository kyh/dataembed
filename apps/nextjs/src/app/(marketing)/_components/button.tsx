import type { VariantProps } from "class-variance-authority";
import React from "react";
import Link from "next/link";
import { cva } from "class-variance-authority";

const buttonVariants = cva(
  "outline-inset flex items-center justify-center rounded-full text-center font-medium transition-colors duration-500 ease-in-out focus:outline focus:outline-2",
  {
    variants: {
      variant: {
        default:
          "text-base-900 hover:bg-base-200 focus:outline-base-200 bg-white",
        accent:
          "bg-accent-600 hover:bg-accent-700 focus:outline-accent-700 text-white",
        muted:
          "bg-base-800 hover:bg-base-700 focus:outline-base-700 text-white",
        alternative:
          "bg-meshLightBlue hover:bg-meshYellow text-black focus:outline-white",
        none: "",
      },
      size: {
        xxs: "h-7.5 px-5 py-2 text-xs",
        xs: "h-9 px-6 py-3 text-xs",
        sm: "h-10 px-6 py-3 text-sm",
        base: "h-11 px-8 py-4 text-base",
        md: "text-md h-12 px-8 py-4",
        lg: "h-13 px-8 py-4 text-lg",
        xl: "h-14 px-8 py-4 text-lg",
      },
      iconSize: {
        xxs: "size-7.5 py-2 text-xs",
        xs: "size-9 text-xs",
        sm: "size-10 text-sm",
        base: "size-11 text-base",
        md: "text-md size-12",
        lg: "size-13 text-lg",
        xl: "size-14 text-base",
      },
      gap: {
        xs: "gap-2",
        sm: "gap-4",
        base: "gap-8",
        md: "gap-10",
        lg: "gap-12",
      },
      iconOnly: {
        true: "",
        false: "",
      },
    },
    compoundVariants: [
      {
        iconOnly: true,
        className: "px-0",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "base",
    },
  },
);

type ButtonProps = {
  onlyIconSize?: string;
  iconOnly?: boolean;
  isLink?: boolean;
  className?: string;
  href?: string;
  children?: React.ReactNode;
  [key: string]: unknown; // For other HTML attributes
} & VariantProps<typeof buttonVariants>;

export const Button = ({
  variant = "default",
  size = "base",
  iconOnly = false,
  gap,
  isLink = false,
  className = "",
  href,
  children,
  ...rest
}: ButtonProps) => {
  const combinedClasses = `${buttonVariants({
    variant,
    size: iconOnly ? undefined : size,
    iconSize: iconOnly ? size : undefined,
    gap: !iconOnly && gap ? gap : undefined,
    iconOnly,
  })} ${className}`.trim();

  if (isLink && href) {
    return (
      <Link href={href} className={combinedClasses} {...rest}>
        {children}
      </Link>
    );
  }

  return (
    <button className={combinedClasses} {...rest}>
      {children}
    </button>
  );
};
