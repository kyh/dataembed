import type { ReactNode } from "react";

export const SectionLabel = ({ children }: { children: ReactNode }) => (
  <div className="flex h-7 items-center px-1.5 text-xs font-medium text-subtle-foreground not-first:mt-2.5">
    <span>{children}</span>
  </div>
);
