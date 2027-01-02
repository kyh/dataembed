"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import * as React from "react";

const ARRIVE = { duration: 0.42, ease: [0.22, 1, 0.36, 1] } as const;

/** A page of the app drawn faintly, where what is already known stands in real words. */
const PreviewWindow = ({ className, ...props }: React.ComponentProps<"div">) => (
  <LazyMotion features={domAnimation}>
    <MotionConfig reducedMotion="user">
      <div
        data-slot="preview-window"
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-card border border-foreground/8 bg-card text-(length:--ui-text) text-card-foreground",
          className,
        )}
        {...props}
      />
    </MotionConfig>
  </LazyMotion>
);

const PreviewHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="preview-header"
    className={cn(
      "flex h-12 shrink-0 items-center gap-2.5 border-b border-foreground/6 px-5",
      className,
    )}
    {...props}
  />
);

const previewBarVariants = cva("block shrink-0 bg-foreground/6", {
  defaultVariants: { variant: "words" },
  variants: {
    variant: {
      block: "rounded-md",
      event: "h-4 w-full rounded-sm bg-foreground/10",
      words: "h-2 rounded-full",
    },
  },
});

/** What isn't known yet. Its size comes from `className`. */
const PreviewBar = ({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof previewBarVariants>) => (
  <span
    data-slot="preview-bar"
    className={cn(previewBarVariants({ variant }), className)}
    {...props}
  />
);

const previewTextVariants = cva("block truncate", {
  defaultVariants: { tone: "default" },
  variants: {
    tone: {
      default: "",
      quiet: "text-xs text-muted-foreground",
      strong: "font-medium",
    },
  },
});

/** Words that come into focus where a bar stood; `index` staggers a row or a column of them. */
const PreviewText = ({
  children,
  className,
  index = 0,
  tone,
}: VariantProps<typeof previewTextVariants> & {
  children: string;
  className?: string;
  index?: number;
}) => (
  <m.span
    key={children}
    data-slot="preview-text"
    initial={{ filter: "blur(3px)", opacity: 0, y: 4 }}
    animate={{ filter: "blur(0px)", opacity: 1, y: 0 }}
    transition={{ ...ARRIVE, delay: index * 0.03 }}
    className={cn(previewTextVariants({ tone }), className)}
  >
    {children}
  </m.span>
);

export { PreviewBar, PreviewHeader, PreviewText, PreviewWindow };
