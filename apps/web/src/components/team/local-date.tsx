"use client";

import { formatDateForDisplay } from "@repo/datagrid/lib/data-grid-values";

import { useHydrated } from "@/hooks/use-hydrated";
import { formatDate } from "@/lib/format";

/**
 * A timestamp's day in the viewer's locale and time zone. The server and the hydrating client
 * render the pinned UTC date, so it can't cause a hydration mismatch; the local one follows.
 */
export const LocalDate = ({ className, value }: { className?: string; value: string }) => {
  const hydrated = useHydrated();
  return (
    <time dateTime={value} className={className}>
      {hydrated ? formatDateForDisplay(value) : formatDate(value)}
    </time>
  );
};
