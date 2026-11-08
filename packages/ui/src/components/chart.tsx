"use client";

import { cn } from "cn";
import { createContext, useContext, useId, useMemo } from "react";
import * as RechartsPrimitive from "recharts";
import type { TooltipValueType } from "recharts";
import { z } from "zod";

/** Each theme's selector: a chart's colors are set under it. */
const THEMES = { dark: ".dark", light: "" } as const;
type Theme = keyof typeof THEMES;
const THEME_NAMES: readonly Theme[] = ["light", "dark"];

const INITIAL_DIMENSION = { height: 200, width: 320 } as const;
type TooltipNameType = number | string;

export type ChartConfig = Record<
  string,
  {
    icon?: React.ComponentType;
    label?: React.ReactNode;
  } & ({ color?: string; theme?: never } | { color?: never; theme: Record<Theme, string> })
>;

interface ChartContextProps {
  config: ChartConfig;
}

const ChartContext = createContext<ChartContextProps | null>(null);

const useChart = () => {
  const context = useContext(ChartContext);
  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }
  return context;
};

type TooltipItem = NonNullable<
  RechartsPrimitive.DefaultTooltipContentProps<TooltipValueType, TooltipNameType>["payload"]
>[number];

/**
 * The config entry an item is labelled by: the one its `key` field (or its data point's) names,
 * else `key`'s own. The data is the caller's, of any shape: a field names an entry only when it is
 * text.
 */
const itemConfigOf = (
  config: ChartConfig,
  item: RechartsPrimitive.LegendPayload | TooltipItem,
  key: string,
) => {
  const named = z.object({ [key]: z.string() });
  const configKey =
    named.safeParse(item).data?.[key] ?? named.safeParse(item.payload).data?.[key] ?? key;
  return config[configKey] ?? config[key];
};

const ChartStyle = ({ config, id }: { config: ChartConfig; id: string }) => {
  const colored = Object.entries(config).filter(([, item]) => item.theme ?? item.color);
  if (colored.length === 0) {
    return null;
  }
  const css = THEME_NAMES.map((theme) => {
    const colors = colored.flatMap(([key, item]) => {
      const color = item.theme?.[theme] ?? item.color;
      return color ? [`  --color-${key}: ${color};`] : [];
    });
    return `${THEMES[theme]} [data-chart=${id}] {\n${colors.join("\n")}\n}`;
  }).join("\n");
  return <style>{css}</style>;
};

const ChartContainer = ({
  id,
  className,
  children,
  config,
  initialDimension = INITIAL_DIMENSION,
  ...props
}: React.ComponentProps<"div"> & {
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"];
  config: ChartConfig;
  initialDimension?: {
    height: number;
    width: number;
  };
}) => {
  const uniqueId = useId();
  const chartId = `chart-${id ?? uniqueId.replaceAll(":", "")}`;
  const context = useMemo(() => ({ config }), [config]);
  return (
    <ChartContext value={context}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer initialDimension={initialDimension}>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext>
  );
};

const ChartTooltip = RechartsPrimitive.Tooltip;

type ChartIndicator = "dashed" | "dot" | "line";

const ChartTooltipIndicator = ({
  color,
  indicator,
  nestLabel,
}: {
  color: string | undefined;
  indicator: ChartIndicator;
  nestLabel: boolean;
}) => (
  <div
    className={cn("shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)", {
      "h-2.5 w-2.5": indicator === "dot",
      "my-0.5": nestLabel && indicator === "dashed",
      "w-0 border-[1.5px] border-dashed bg-transparent": indicator === "dashed",
      "w-1": indicator === "line",
    })}
    style={
      // SAFETY: only `--*` custom properties, which the DOM style API accepts but the CSSProperties index type omits
      { "--color-bg": color, "--color-border": color } as React.CSSProperties
    }
  />
);

const ChartTooltipItem = ({
  color,
  configKey,
  formatValue,
  hideIndicator,
  indicator,
  item,
  label,
  nestLabel,
}: {
  color: string | undefined;
  configKey: string;
  formatValue: (value: number) => string;
  hideIndicator: boolean;
  indicator: ChartIndicator;
  item: TooltipItem;
  label: React.ReactNode;
  nestLabel: boolean;
}) => {
  const { config } = useChart();
  const itemConfig = itemConfigOf(config, item, configKey);
  const Icon = itemConfig?.icon;
  const number = z.number().safeParse(item.value).data;
  return (
    <>
      {Icon ? (
        <Icon />
      ) : (
        !hideIndicator && (
          <ChartTooltipIndicator
            color={color ?? item.payload?.fill ?? item.color}
            indicator={indicator}
            nestLabel={nestLabel}
          />
        )
      )}
      <div
        className={cn(
          "flex flex-1 justify-between gap-4 leading-none",
          nestLabel ? "items-end" : "items-center",
        )}
      >
        <div className="grid gap-1.5">
          {nestLabel ? label : null}
          <span className="text-muted-foreground">{itemConfig?.label ?? item.name}</span>
        </div>
        {item.value !== undefined && (
          <span className="font-mono font-medium text-foreground tabular-nums">
            {number === undefined ? String(item.value) : formatValue(number)}
          </span>
        )}
      </div>
    </>
  );
};

const localeNumber = (value: number) => value.toLocaleString();

const ChartTooltipContent = ({
  active,
  payload,
  className,
  formatValue = localeNumber,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  color,
  nameKey,
  labelKey,
}: React.ComponentProps<typeof RechartsPrimitive.Tooltip> &
  React.ComponentProps<"div"> & {
    /** A number value as the tooltip shows it (currency, decimals); default the locale's. */
    formatValue?: (value: number) => string;
    hideIndicator?: boolean;
    hideLabel?: boolean;
    indicator?: ChartIndicator;
    labelKey?: string;
    nameKey?: string;
  } & Omit<
    RechartsPrimitive.DefaultTooltipContentProps<TooltipValueType, TooltipNameType>,
    "accessibilityLayer"
  >) => {
  const { config } = useChart();

  const tooltipLabel = useMemo(() => {
    const [item] = payload ?? [];
    if (hideLabel || payload === undefined || item === undefined) {
      return null;
    }
    const key = `${labelKey ?? item.dataKey ?? item.name ?? "value"}`;
    const ownLabel = labelKey ? undefined : z.string().safeParse(label).data;
    const value =
      ownLabel === undefined
        ? itemConfigOf(config, item, key)?.label
        : (config[ownLabel]?.label ?? ownLabel);
    if (labelFormatter) {
      return (
        <div className={cn("font-medium", labelClassName)}>{labelFormatter(value, payload)}</div>
      );
    }
    if (!value) {
      return null;
    }
    return <div className={cn("font-medium", labelClassName)}>{value}</div>;
  }, [label, labelFormatter, payload, hideLabel, labelClassName, config, labelKey]);

  if (!active || !payload?.length) {
    return null;
  }

  const nestLabel = payload.length === 1 && indicator !== "dot";

  return (
    <div
      className={cn(
        "grid min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl",
        className,
      )}
    >
      {nestLabel ? null : tooltipLabel}
      <div className="grid gap-1.5">
        {payload
          .filter((item) => item.type !== "none")
          .map((item, index) => (
            <div
              key={index}
              className={cn(
                "flex w-full flex-wrap items-stretch gap-2 [&>svg]:h-2.5 [&>svg]:w-2.5 [&>svg]:text-muted-foreground",
                indicator === "dot" && "items-center",
              )}
            >
              {formatter && item.value !== undefined && item.name ? (
                formatter(item.value, item.name, item, index, item.payload)
              ) : (
                <ChartTooltipItem
                  color={color}
                  configKey={`${nameKey ?? item.name ?? item.dataKey ?? "value"}`}
                  formatValue={formatValue}
                  hideIndicator={hideIndicator}
                  indicator={indicator}
                  item={item}
                  label={tooltipLabel}
                  nestLabel={nestLabel}
                />
              )}
            </div>
          ))}
      </div>
    </div>
  );
};

const ChartLegend = RechartsPrimitive.Legend;

const ChartLegendContent = ({
  className,
  hideIcon = false,
  payload,
  verticalAlign = "bottom",
  nameKey,
}: React.ComponentProps<"div"> & {
  hideIcon?: boolean;
  nameKey?: string;
} & RechartsPrimitive.DefaultLegendContentProps) => {
  const { config } = useChart();

  if (!payload?.length) {
    return null;
  }

  return (
    <div
      className={cn(
        "flex items-center justify-center gap-4",
        verticalAlign === "top" ? "pb-3" : "pt-3",
        className,
      )}
    >
      {payload
        .filter((item) => item.type !== "none")
        .map((item) => {
          const key = `${nameKey ?? item.dataKey ?? "value"}`;
          const itemConfig = itemConfigOf(config, item, key);
          const Icon = itemConfig?.icon;
          return (
            <div
              key={item.value ?? key}
              className="flex items-center gap-1.5 [&>svg]:h-3 [&>svg]:w-3 [&>svg]:text-muted-foreground"
            >
              {Icon && !hideIcon ? (
                <Icon />
              ) : (
                <div
                  className="h-2 w-2 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: item.color }}
                />
              )}
              {itemConfig?.label}
            </div>
          );
        })}
    </div>
  );
};

export {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  ChartStyle,
};
