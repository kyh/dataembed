import type { VariantProps } from "class-variance-authority";
import React from "react";
import { cva } from "class-variance-authority";

const wrapperVariants = cva("", {
  variants: {
    variant: {
      standard: "w-full overflow-hidden px-8 xl:overflow-visible 2xl:px-12",
      paddinglessDesktop:
        "mx-auto max-w-6xl overflow-hidden px-4 xl:overflow-visible xl:px-0",
      prose:
        "prose text-base-400 prose-blockquote:border-l-accent prose-a:border-white prose-a:border-b prose-a:no-underline prose-a:text-white prose-a:transition-colors prose-a:duration-200 prose-a:hover:border-solid prose-a:hover:text-accent-500 prose-headings:font-medium prose-headings:text-white prose-pre:border prose-li:marker:text-accent-400 prose-pre:rounded-xl prose-blockquote:text-base-500 prose-pre:border-base-300 prose-ul:[list-style-type:'///'] prose-pre:scrollbar-hide prose-tr:border-base-800 prose-thead:border-base-800 prose-strong:text-white w-full max-w-none",
    },
  },
  defaultVariants: {
    variant: "standard",
  },
});

type WrapperProps = {
  className?: string;
  id?: string;
  children: React.ReactNode;
} & VariantProps<typeof wrapperVariants>;

export const Wrapper = ({
  variant = "standard",
  className = "",
  id,
  children,
}: WrapperProps) => {
  // Combine the classes for the specified variant with any extra classes
  const classes = `${wrapperVariants({ variant })} ${className}`.trim();

  return (
    <div className={classes} id={id}>
      {children}
    </div>
  );
};
