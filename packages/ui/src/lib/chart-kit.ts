import type { ChartPoint, ChartTheme } from "@tanstack/charts";
import { tooltip } from "@tanstack/charts/tooltip";

/** The theme's series colors, in order: the chart tokens, then three dot colors. */
export const CHART_PALETTE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--dot-teal)",
  "var(--dot-indigo)",
  "var(--dot-pink)",
] as const;

/** The nth series' color, wrapping. */
export const colorAt = (index: number) =>
  CHART_PALETTE[index % CHART_PALETTE.length] ?? "currentColor";

/** What a chart with nothing of its own to color paints in. */
export const MUTED_FILL = "color-mix(in oklab, var(--muted-foreground) 35%, transparent)";

/** A number as a chart writes it: in full for a tooltip, short for an axis. */
export type FormatNumber = (value: number) => string;

/** Charts draw in the app's tokens, so they follow light and dark without a switch. */
export const CHART_THEME = {
  background: "transparent",
  foreground: "var(--muted-foreground)",
  grid: "currentColor",
  muted: "var(--muted-foreground)",
  palette: CHART_PALETTE,
} satisfies Partial<ChartTheme>;

/** The tooltip's surface, styled like the app's popovers. */
export const TOOLTIP_CLASS =
  "rounded-lg bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-pop";

/** A share of the largest value (0 to 1), for shading: 0 when every value is 0 or less. */
export const shareOf = (value: number, max: number) => (max > 0 ? Math.max(0, value / max) : 0);

/** A fill that deepens with `share` (0 to 1) of `color`. */
export const shadeOf = (share: number, color: string = CHART_PALETTE[0]) =>
  `color-mix(in oklab, ${color} ${Math.round(8 + share * 84)}%, transparent)`;

/** The tooltip for a chart whose hovered mark is one datum: its title and rows. */
export const datumTooltip = <TDatum>(
  describe: (datum: TDatum) => {
    color?: string;
    rows: { label: string; value: string }[];
    title: string;
  },
) => ({
  className: TOOLTIP_CLASS,
  content: (points: readonly ChartPoint<TDatum>[]) => {
    const [point] = points;

    return point === undefined ? { rows: [] } : describe(point.datum);
  },
  use: tooltip,
});

const PERCENT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, style: "percent" });

const AXIS_LABEL_LENGTH = 24;
const AXIS_LABEL_END = 9;

/** A category's name on an axis, cut in its middle: names that start alike differ at the end. */
export const axisLabelOf = (label: string) =>
  label.length > AXIS_LABEL_LENGTH
    ? `${label.slice(0, AXIS_LABEL_LENGTH - AXIS_LABEL_END - 1).trimEnd()}…${label.slice(-AXIS_LABEL_END).trimStart()}`
    : label;

/** A row's share of a total, as a percent with one decimal at most. */
export const percentOf = (value: number, total: number) =>
  PERCENT.format(total === 0 ? 0 : value / total);
