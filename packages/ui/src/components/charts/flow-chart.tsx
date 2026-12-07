"use client";

import type { ChartCurve } from "@tanstack/charts";
import { defineChart, link, rect, text } from "@tanstack/charts";
import { sankeyDiagram } from "@tanstack/charts/network/sankey";
import { Chart } from "@tanstack/charts/react";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_THEME, colorAt, TOOLTIP_CLASS } from "../../lib/chart-kit.ts";
import { tooltip } from "@tanstack/charts/tooltip";

interface FlowLink {
  source: string;
  target: string;
  value: number;
}

const bump = (points: readonly (readonly [number, number])[]) => {
  const [start, end] = [points[0], points.at(-1)];

  if (start === undefined || end === undefined) {
    return "";
  }

  const middle = (start[0] + end[0]) / 2;

  return `M${start[0]},${start[1]}C${middle},${start[1]} ${middle},${end[1]} ${end[0]},${end[1]}`;
};

const BUMP_X = {
  area: (top) => bump(top),
  line: bump,
} satisfies ChartCurve;

/** Amounts moving from one stage or group to the next, as bands between labeled nodes (Sankey). */
export const FlowChart = ({
  ariaLabel,
  flows,
  format,
  height = 300,
}: {
  ariaLabel: string;
  flows: readonly FlowLink[];
  format: FormatNumber;
  height?: number;
}) => {
  const definition = useMemo(() => {
    const links = flows.filter((flow) => flow.value > 0 && flow.source !== flow.target);
    const names = [...new Set(links.flatMap((flow) => [flow.source, flow.target]))];
    const nodes = names.map((name, index) => ({ color: colorAt(index), name }));
    const colorOf = new Map(nodes.map((node) => [node.name, node.color]));

    return defineChart({
      guides: false,
      marks: [
        sankeyDiagram({
          links,
          marks: ({ chart, links: placed, nodes: layout }) =>
            [
              link(placed, {
                curve: BUMP_X,
                key: "key",
                lineCap: "butt",
                stroke: (flow) => colorOf.get(flow.sourceKey.toString()) ?? "currentColor",
                strokeOpacity: 0.3,
                strokeWidth: (flow) => Math.max(1, flow.width),
                x1: "x1",
                x2: "x2",
                y1: "y1",
                y2: "y2",
              }),
              rect(layout, {
                fill: "currentColor",
                inset: 0,
                key: "key",
                radius: 2,
                x1: "x0",
                x2: "x1",
                y1: "y0",
                y2: "y1",
              }),
              text(layout, {
                anchor: (node) => (node.x < chart.x + chart.width / 2 ? "start" : "end"),
                dx: (node) => (node.x < chart.x + chart.width / 2 ? 10 : -10),
                fill: "var(--foreground)",
                fontSize: 11,
                key: "key",
                text: (node) => `${node.data.name} ${format(node.value)}`,
                x: "x",
                y: "y",
              }),
            ] as const,
          nodeKey: "name",
          nodePadding: 14,
          nodeWidth: 8,
          nodes,
          source: "source",
          target: "target",
          value: "value",
        }),
      ],
      scales: { x: null, y: null },
      theme: CHART_THEME,
      tooltip: {
        className: TOOLTIP_CLASS,
        content: (points) => {
          const datum = points[0]?.datum;

          if (datum === undefined) {
            return { rows: [] };
          }

          return datum.kind === "link"
            ? {
                rows: [{ label: "Amount", value: format(datum.value) }],
                title: `${datum.sourceKey} → ${datum.targetKey}`,
              }
            : { rows: [{ label: "Total", value: format(datum.value) }], title: datum.data.name };
        },
        use: tooltip,
      },
    });
  }, [flows, format]);

  return <Chart ariaLabel={ariaLabel} className="text-xs" definition={definition} height={height} />;
};
