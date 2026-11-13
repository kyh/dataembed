import type { HTMLAttributes } from "react";
import { cn } from "cn";

export const Cross = ({ className, ...rest }: HTMLAttributes<HTMLDivElement>) => (
  <div
    {...rest}
    aria-hidden="true"
    className={cn(
      "pointer-events-none absolute hidden size-5 items-center justify-center lg:flex",
      className,
    )}
  >
    <div className="bg-base-50 absolute h-px w-full" />
    <div className="bg-base-50 absolute h-full w-px" />
  </div>
);
