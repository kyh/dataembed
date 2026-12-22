"use client";

import { defineChart } from "@tanstack/charts";
import { treemap } from "@tanstack/charts/hierarchy/treemap";
import { Chart } from "@tanstack/charts/react";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_THEME, colorAt, datumTooltip, MUTED_FILL, percentOf } from "../../lib/chart-kit.ts";
import { ChartLegend } from "./chart-legend.tsx";

interface TreemapTile {
  color: string;
  group: string | null;
  label: string;
  value: number;
}

interface GivenTile {
  color?: string;
  group?: string;
  label: string;
  value: number;
}

const SEPARATOR = "\u001F";

const coloredTiles = (tiles: readonly GivenTile[]) => {
  const groups = [
    ...new Set(tiles.flatMap((tile) => (tile.group === undefined ? [] : [tile.group]))),
  ];

  const shown = tiles.filter((tile) => tile.value > 0);

  const colored = shown.map<TreemapTile>((tile, index) => ({
    color:
      tile.group === undefined
        ? (tile.color ?? colorAt(index))
        : colorAt(groups.indexOf(tile.group)),
    group: tile.group ?? null,
    label: tile.label,
    value: tile.value,
  }));

  return { colored, groups };
};

/**
 * Parts of a whole as tiles sized by value, each labeled where it fits; with groups, tiles nest
 * and take their group's color, named in a legend.
 */
export const TreemapChart = ({
  ariaLabel,
  format,
  height = 280,
  tiles,
}: {
  ariaLabel: string;
  format: FormatNumber;
  height?: number;
  tiles: readonly GivenTile[];
}) => {
  const { colored, groups } = useMemo(() => coloredTiles(tiles), [tiles]);
  const total = colored.reduce((sum, tile) => sum + tile.value, 0);

  const definition = useMemo(
    () =>
      defineChart({
        guides: false,
        marks: [
          treemap(colored, {
            delimiter: SEPARATOR,
            fill: (node) => node.data?.color ?? MUTED_FILL,
            inset: 1,
            label: (node) => node.name,
            labelFill: "var(--background)",
            paddingInner: 2,
            path: (tile) =>
              tile.group === null ? tile.label : `${tile.group}${SEPARATOR}${tile.label}`,
            radius: 3,
            value: "value",
          }),
        ],
        scales: { x: null, y: null },
        theme: CHART_THEME,
        tooltip: datumTooltip<{ data: TreemapTile | null; name: string; value: number }>(
          (node) => ({
            color: node.data?.color,
            rows: [
              ...(node.data?.group === null || node.data === null
                ? []
                : [{ label: "Group", value: node.data.group }]),
              { label: "Value", value: format(node.value) },
              { label: "Share", value: percentOf(node.value, total) },
            ],
            title: node.name,
          }),
        ),
      }),
    [colored, format, total],
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Chart ariaLabel={ariaLabel} className="text-xs" definition={definition} height={height} />
      {groups.length < 2 ? null : (
        <ChartLegend
          items={groups.map((group, index) => ({ color: colorAt(index), label: group }))}
        />
      )}
    </div>
  );
};
