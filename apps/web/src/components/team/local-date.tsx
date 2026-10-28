"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { formatDateForDisplay } from "@repo/datagrid/lib/data-grid-values";

import { formatDate } from "@/lib/format";

/**
 * A timestamp's day in the viewer's locale and time zone. The server and the hydrating client
 * render the pinned UTC date, so it can't cause a hydration mismatch; the local one follows.
 */
export const LocalDate = ({ className, value }: { className?: string; value: string }) => {
  const hydrated = useIsHydrated();
  return (
    <time dateTime={value} className={className}>
      {hydrated ? formatDateForDisplay(value) : formatDate(value)}
    </time>
  );
};
