import type { ReactNode } from "react";
import { cn } from "cn";

/** The site's measure: a centered column with side gutters. */
export const Wrapper = ({
  className,
  id,
  children,
}: {
  className?: string;
  id?: string;
  children: ReactNode;
}) => (
  <div className={cn("mx-auto w-full max-w-290 px-6 2xl:max-w-380 2xl:px-12", className)} id={id}>
    {children}
  </div>
);
