"use client";

import type { SpecRows } from "@repo/contract/plugin/spec-rows";
import { numberAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Suspense, useMemo } from "react";

import { ChoroplethChart, PointMapChart } from "#/components/charts/dashboard-charts.tsx";

import { formatsOf } from "./spec-format.ts";
import { chartWithRows } from "./spec-rows-frame.tsx";

const GeoMap = ({ node, rows }: { node: UiNodeOf<"geoMap">; rows: SpecRows }) => {
  const regions = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const value = numberAt(row, node.value);
        const region = textAt(row, node.region);

        return value === null || region === "" ? [] : [{ region, value }];
      }),
    [node, rows],
  );

  return (
    <ChoroplethChart
      ariaLabel={node.value}
      format={formatsOf(node.format, node.currency).format}
      regions={regions}
      scope={node.scope ?? "world"}
    />
  );
};

const MAP_LOADING = <Skeleton className="aspect-[2/1] w-full" />;

export const SpecGeoMap = chartWithRows<UiNodeOf<"geoMap">>((props) => (
  <Suspense fallback={MAP_LOADING}>
    <GeoMap {...props} />
  </Suspense>
));

const PointMap = ({ node, rows }: { node: UiNodeOf<"pointMap">; rows: SpecRows }) => {
  const places = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const [latitude, longitude] = [numberAt(row, node.latitude), numberAt(row, node.longitude)];

        return latitude === null || longitude === null
          ? []
          : [
              {
                label: node.label === undefined ? null : textAt(row, node.label),
                latitude,
                longitude,
                size: node.size === undefined ? null : numberAt(row, node.size),
              },
            ];
      }),
    [node, rows],
  );

  return (
    <PointMapChart
      ariaLabel={node.label ?? "Places"}
      format={formatsOf(node.format, node.currency).format}
      places={places}
      scope={node.scope ?? "world"}
    />
  );
};

export const SpecPointMap = chartWithRows<UiNodeOf<"pointMap">>((props) => (
  <Suspense fallback={MAP_LOADING}>
    <PointMap {...props} />
  </Suspense>
));
