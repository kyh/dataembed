"use client";

import { Skeleton } from "@repo/ui/components/skeleton";
import dynamic from "next/dynamic";

const loading = () => <Skeleton className="h-60 w-full" />;

/**
 * The dashboard charts, each loaded when one first renders, in the browser, where it measures its
 * box: the chart library stays out of pages that draw none.
 */
export const CartesianChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/cartesian-chart");

    return charts.CartesianChart;
  },
  { loading, ssr: false },
);

export const DonutChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/donut-chart");

    return charts.DonutChart;
  },
  { loading, ssr: false },
);

export const TreemapChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/treemap-chart");

    return charts.TreemapChart;
  },
  { loading, ssr: false },
);

export const FlowChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/flow-chart");

    return charts.FlowChart;
  },
  { loading, ssr: false },
);

export const ScatterChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/scatter-chart");

    return charts.ScatterChart;
  },
  { loading, ssr: false },
);

export const HeatmapChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/heatmap-chart");

    return charts.HeatmapChart;
  },
  { loading, ssr: false },
);

export const RangeChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/range-chart");

    return charts.RangeChart;
  },
  { loading, ssr: false },
);

export const WaterfallChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/waterfall-chart");

    return charts.WaterfallChart;
  },
  { loading, ssr: false },
);

export const HistogramChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/distribution-chart");

    return charts.HistogramChart;
  },
  { loading, ssr: false },
);

export const BoxChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/distribution-chart");

    return charts.BoxChart;
  },
  { loading, ssr: false },
);

export const TimelineChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/timeline-chart");

    return charts.TimelineChart;
  },
  { loading, ssr: false },
);

export const ChoroplethChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/geo-chart");

    return charts.ChoroplethChart;
  },
  { loading, ssr: false },
);

export const PointMapChart = dynamic(
  async () => {
    const charts = await import("@repo/ui/components/charts/geo-chart");

    return charts.PointMapChart;
  },
  { loading, ssr: false },
);
