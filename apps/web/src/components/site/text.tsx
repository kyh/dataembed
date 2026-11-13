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
      displayLG: "text-3xl md:text-4xl lg:text-5xl",
      displayMD: "text-2xl md:text-3xl lg:text-4xl",
      displaySM: "text-lg sm:text-xl md:text-2xl lg:text-3xl",
      textBase: "text-base",
      textLG: "text-base sm:text-lg md:text-xl",
      textSM: "text-sm",
      textXL: "text-lg sm:text-xl md:text-2xl",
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

/** A heading's two lines: what it says, then the muted line that qualifies it. */
export const TwoTone = ({ lead, rest }: { lead: ReactNode; rest: ReactNode }) => (
  <>
    <span className="text-foreground block">{lead}</span>{" "}
    <span className="text-muted-foreground block">{rest}</span>
  </>
);
