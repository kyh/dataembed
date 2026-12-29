import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import type { HTMLAttributes, ReactNode } from "react";

const textVariants = cva("", {
  defaultVariants: {
    variant: "textBase",
  },
  variants: {
    tone: {
      foreground: "text-foreground",
      muted: "text-muted-foreground",
    },
    variant: {
      displayLG: "text-3xl font-medium tracking-tight md:text-4xl lg:text-5xl",
      displayMD: "text-2xl font-medium tracking-tight md:text-3xl lg:text-4xl",
      displaySM: "text-lg font-medium tracking-tight sm:text-xl md:text-2xl lg:text-3xl",
      prose: "text-base leading-7",
      proseHeading: "text-2xl font-medium tracking-tight",
      proseSubheading: "text-base font-medium tracking-tight",
      textBase: "text-base",
      textLG: "text-base sm:text-lg md:text-xl",
      textSM: "text-sm",
      textXL: "text-lg tracking-tight sm:text-xl md:text-2xl",
      titleLG: "text-base tracking-tight sm:text-lg md:text-xl",
    },
  },
});

type TextProps = {
  tag?: "p" | "h1" | "h2" | "h3";
  children: ReactNode;
} & VariantProps<typeof textVariants> &
  HTMLAttributes<HTMLElement>;

export const Text = ({
  tag: Tag = "p",
  className,
  tone,
  variant,
  children,
  ...rest
}: TextProps) => (
  <Tag className={cn(textVariants({ tone, variant }), className)} {...rest}>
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
