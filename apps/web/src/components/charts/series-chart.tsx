"use client";

import { Skeleton } from "@repo/ui/components/skeleton";
import dynamic from "next/dynamic";

/**
 * The chart library is large and only a chart needs it, while view types bind eagerly with the records
 * page: it loads when a chart first renders, in the browser, where it measures its box.
 */
export const SeriesChart = dynamic(
  async () => {
    const { SeriesChart: Chart } = await import("@repo/ui/components/series-chart");

    return Chart;
  },
  { loading: () => <Skeleton className="aspect-video w-full" />, ssr: false },
);
