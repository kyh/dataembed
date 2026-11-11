import type { ReactNode } from "react";
import { cn } from "cn";

import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Wrapper } from "./wrapper";

interface MarketingSectionProps {
  /** The in-page anchor (`/#features`). */
  id?: string;
  /** Stripes along the section's foot; on by default. */
  stripes?: boolean;
  /** The section's own spacing, e.g. its bottom padding. */
  className?: string;
  children: ReactNode;
}

/** A landing-page section below the hero: ruled off on top, a cross at each top corner. */
export const MarketingSection = ({
  id,
  stripes = true,
  className,
  children,
}: MarketingSectionProps) => (
  <section>
    <Wrapper
      id={id}
      className={cn("border-base-800 relative scroll-mt-24 border-t pt-24 lg:pt-32", className)}
    >
      <Cross className="-top-[0.6rem] -right-[0.65rem]" />
      <Cross className="-top-[0.6rem] -left-[0.65rem]" />
      {stripes ? (
        <StripesBG
          variant="base"
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/5 border-t"
        />
      ) : null}
      {children}
    </Wrapper>
  </section>
);
