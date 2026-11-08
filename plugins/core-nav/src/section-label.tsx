import type { ReactNode } from "react";

/** A sidebar group's label. */
export const SectionLabel = ({ children }: { children: ReactNode }) => (
  <div className="flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
    <span>{children}</span>
  </div>
);
