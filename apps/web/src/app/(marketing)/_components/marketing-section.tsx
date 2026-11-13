import type { ReactNode } from "react";
import { cn } from "cn";

import type { Stripes } from "./stripes-bg";
import { Cross } from "./cross";
import { StripesBG } from "./stripes-bg";
import { Wrapper } from "./wrapper";

interface MarketingSectionProps {
  /** The in-page anchor (`/#features`). */
  id?: string;
  /** Stripes along the foot of the padded part, in that variant. */
  stripes?: Stripes;
  /** The padded part's own spacing, e.g. its bottom padding. */
  className?: string;
  children: ReactNode;
  /** Edge to edge under the padded part: a grid of tiles, as the template's feature sections. */
  bleed?: ReactNode;
}

/** A landing-page section below the hero: ruled off on top, a cross at each top corner. */
export const MarketingSection = ({
  id,
  stripes,
  className,
  children,
  bleed,
}: MarketingSectionProps) => (
  <section>
    <Wrapper
      id={id}
      className={cn("border-base-800 relative scroll-mt-24 border-t pt-32 pb-8", className)}
    >
      <Cross className="-top-2.5 -right-2.5" />
      <Cross className="-top-2.5 -left-2.5" />
      {stripes ? (
        <StripesBG
          variant={stripes}
          className="border-base-800 absolute inset-0 -mx-px mt-auto h-1/5 border-t"
        />
      ) : null}
      {children}
    </Wrapper>
    {bleed}
  </section>
);
