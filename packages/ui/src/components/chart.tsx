"use client";

import { hasContent } from "@repo/ui/lib/has-content";
import { cn } from "cn";
import { createContext, useContext, useId } from "react";
import * as RechartsPrimitive from "recharts";
import { z } from "zod";

const INITIAL_DIMENSION = { height: 200, width: 320 } as const;

const filledSchema = z.object({ fill: z.string() });

const tooltipNumber = z.number();

/** Each series' color and label, by its data key. */
export type ChartConfig = Record<string, { color: string; label: React.ReactNode }>;

const ChartContext = createContext<ChartConfig | null>(null);

const useChart = () => {
  const config = useContext(ChartContext);

  if (!config) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }

  return config;
};

/** A chart sized to its parent; inside it, each series' color is `var(--color-<key>)`. */
const ChartContainer = ({
  children,
  className,
  config,
}: {
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"];
  className?: string;
  config: ChartConfig;
}) => {
  const id = useId();
  const colors = Object.entries(config).map(([key, { color }]) => `  --color-${key}: ${color};`);

  return (
    <ChartContext value={config}>
      <div
        data-slot="chart"
        data-chart={id}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
      >
        <style>{`[data-chart="${id}"] {\n${colors.join("\n")}\n}`}</style>
        <RechartsPrimitive.ResponsiveContainer initialDimension={INITIAL_DIMENSION}>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext>
  );
};

const ChartTooltip = RechartsPrimitive.Tooltip;

const ChartTooltipContent = ({
  active,
  formatValue,
  hideLabel = false,
  label,
  payload,
}: Partial<Pick<RechartsPrimitive.TooltipContentProps, "active" | "label" | "payload">> & {
  /** A number value as the tooltip shows it (currency, decimals). */
  formatValue: (value: number) => string;
  hideLabel?: boolean;
}) => {
  const config = useChart();

  if (active !== true || payload === undefined || payload.length === 0) {
    return null;
  }

  return (
    <div className="grid min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl">
      {hideLabel || !hasContent(label) ? null : <div className="font-medium">{label}</div>}
      <div className="grid gap-1.5">
        {payload
          .filter((item) => item.type !== "none")
          .map((item, index) => {
            const number = tooltipNumber.safeParse(item.value).data;

            return (
              <div key={index} className="flex w-full flex-wrap items-center gap-2">
                <div
                  className="size-2.5 shrink-0 rounded-[2px]"
                  style={{
                    backgroundColor: filledSchema.safeParse(item.payload).data?.fill ?? item.color,
                  }}
                />
                <div className="flex flex-1 items-center justify-between gap-4 leading-none">
                  <span className="text-muted-foreground">
                    {config[String(item.name)]?.label ?? item.name}
                  </span>
                  {item.value !== undefined && (
                    <span className="font-mono font-medium text-foreground tabular-nums">
                      {number === undefined ? String(item.value) : formatValue(number)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};

const ChartLegend = RechartsPrimitive.Legend;

const ChartLegendContent = ({
  payload,
}: Pick<RechartsPrimitive.DefaultLegendContentProps, "payload">) => {
  const config = useChart();

  if (payload === undefined || payload.length === 0) {
    return null;
  }

  return (
    <div className="flex items-center justify-center gap-4 pt-3">
      {payload
        .filter((item) => item.type !== "none")
        .map((item) => {
          const key = String(item.dataKey ?? "value");

          return (
            <div key={item.value ?? key} className="flex items-center gap-1.5">
              <div
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: item.color }}
              />
              {config[key]?.label}
            </div>
          );
        })}
    </div>
  );
};

export { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent };
