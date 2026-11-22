"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { formatDateForDisplay, formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";

/**
 * A timestamp's day in the viewer's locale and time zone. The server and the hydrating client
 * render the pinned UTC date, so it can't cause a hydration mismatch; the local one follows.
 */
export const LocalDate = ({ className, value }: { className?: string; value: string }) => {
  const hydrated = useIsHydrated();

  return (
    <time dateTime={value} className={className}>
      {hydrated ? formatDateForDisplay(value) : formatPinnedDate(value)}
    </time>
  );
};
