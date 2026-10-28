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
    <div className="absolute h-[0.1px] w-full bg-white" />
    <div className="absolute h-full w-[0.1px] bg-white" />
  </div>
);
