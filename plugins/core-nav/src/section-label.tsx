import type { ReactNode } from "react";

/** A sidebar group's label, with an optional control at its end (New object). */
export const SectionLabel = ({ action, children }: { action?: ReactNode; children: ReactNode }) => (
  <div className="flex h-7 items-center justify-between px-2 text-xs font-medium text-muted-foreground">
    <span>{children}</span>
    {action}
  </div>
);
