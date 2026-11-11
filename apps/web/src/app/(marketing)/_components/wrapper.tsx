import type { VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";
import { cva } from "class-variance-authority";
import { cn } from "cn";

const wrapperVariants = cva("", {
  defaultVariants: {
    variant: "standard",
  },
  variants: {
    variant: {
      paddinglessDesktop: "mx-auto max-w-6xl overflow-hidden px-4 xl:overflow-visible xl:px-0",
      standard: "w-full overflow-hidden px-8 xl:overflow-visible 2xl:px-12",
    },
  },
});

type WrapperProps = {
  className?: string;
  id?: string;
  children: ReactNode;
} & VariantProps<typeof wrapperVariants>;

export const Wrapper = ({ variant, className, id, children }: WrapperProps) => (
  <div className={cn(wrapperVariants({ variant }), className)} id={id}>
    {children}
  </div>
);
