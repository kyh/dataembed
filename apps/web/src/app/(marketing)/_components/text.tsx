import type { VariantProps } from "class-variance-authority";
import type { HTMLAttributes, ReactNode } from "react";
import { cva } from "class-variance-authority";
import { cn } from "cn";

const textVariants = cva("", {
  defaultVariants: {
    variant: "textBase",
  },
  variants: {
    variant: {
      displayLG: "text-3xl sm:text-3xl md:text-4xl lg:text-5xl",
      displayMD: "text-2xl sm:text-2xl md:text-3xl lg:text-4xl",
      displayXL: "text-4xl sm:text-4xl md:text-5xl lg:text-6xl",
      textBase: "text-base",
      textLG: "text-base sm:text-lg md:text-xl",
      textSM: "text-sm",
      textXS: "text-xs",
    },
  },
});

type TextProps = {
  tag?: "p" | "h1" | "h2" | "h3";
  children: ReactNode;
} & VariantProps<typeof textVariants> &
  HTMLAttributes<HTMLElement>;

export const Text = ({ tag: Tag = "p", className, variant, children, ...rest }: TextProps) => (
  <Tag className={cn(textVariants({ variant }), className)} {...rest}>
    {children}
  </Tag>
);
