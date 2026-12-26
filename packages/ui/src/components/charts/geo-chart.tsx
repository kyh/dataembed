"use client";

import { defineChart } from "@tanstack/charts";
import * as geo from "@tanstack/charts/geo";
import { Chart } from "@tanstack/charts/react";
import { geoAlbersUsa, geoEqualEarth } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { use, useMemo } from "react";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { z } from "zod";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_PALETTE, CHART_THEME, datumTooltip, shadeOf, shareOf } from "../../lib/chart-kit.ts";
import type { GeoScope } from "../../lib/geo-regions.ts";
import { idByNameOf, regionIdOf, regionNameOf } from "../../lib/geo-regions.ts";

interface Region {
  id: string;
  name: string;
}

interface Atlas {
  features: Feature<Geometry, Region>[];
  idByName: ReadonlyMap<string, string>;
  nameById: ReadonlyMap<string, string>;
}

const ANTARCTICA = "010";

const topologyFrame = z.object({
  arcs: z.array(z.unknown()),
  objects: z.record(z.string(), z.unknown()),
  type: z.literal("Topology"),
});

const topologySchema = z.custom<Topology>((value) => topologyFrame.safeParse(value).success);

const regionNameSchema = z.object({ name: z.string() });

const EMPTY_ATLAS: Atlas = { features: [], idByName: new Map(), nameById: new Map() };

const atlasOf = (file: Topology, objectName: string) => {
  const object = file.objects[objectName];

  if (object === undefined) {
    return EMPTY_ATLAS;
  }

  const converted = feature(file, object);
  const all = "features" in converted ? converted.features : [converted];

  const features = all.flatMap<Feature<Geometry, Region>>((area) => {
    const id = area.id === undefined ? "" : String(area.id);
    const name = regionNameSchema.safeParse(area.properties).data?.name ?? "";

    return id === ANTARCTICA || area.geometry === null
      ? []
      : [{ ...area, properties: { id, name } }];
  });

  return {
    features,
    idByName: idByNameOf(features.map((area) => area.properties)),
    nameById: new Map(features.map((area) => [area.properties.id, area.properties.name])),
  } satisfies Atlas;
};

const atlasOfParsed = (parsed: ReturnType<typeof topologySchema.safeParse>, objectName: string) =>
  parsed.success ? atlasOf(parsed.data, objectName) : EMPTY_ATLAS;

const atlases = new Map<GeoScope, Promise<Atlas>>();

// oxlint-disable-next-line typescript/promise-function-async -- use() suspends on the same promise each render, and an async function would make a new one
const loadAtlas = (scope: GeoScope) => {
  const cached = atlases.get(scope);

  if (cached !== undefined) {
    return cached;
  }

  const loaded =
    scope === "us"
      ? import("us-atlas/states-10m.json").then((module) =>
          atlasOfParsed(topologySchema.safeParse(module.default), "states"),
        )
      : import("world-atlas/countries-110m.json").then((module) =>
          atlasOfParsed(topologySchema.safeParse(module.default), "countries"),
        );

  atlases.set(scope, loaded);
  loaded.catch(() => {
    atlases.delete(scope);
  });

  return loaded;
};

const projectionOf = (scope: GeoScope, fit: FeatureCollection) => ({
  fit,
  inset: 4,
  type: scope === "us" ? geoAlbersUsa : geoEqualEarth,
});

const LAND = "color-mix(in oklab, var(--muted-foreground) 14%, transparent)";
const BORDER = "var(--background)";

/**
 * Places shaded by a number, lowest to highest, on a map of the world or the US, with the top
 * places listed beside it by name. A place the map can't find is left off the map but stays in the list. Suspends while the
 * map's regions load.
 */
export const ChoroplethChart = ({
  ariaLabel,
  format,
  regions,
  scope,
}: {
  ariaLabel: string;
  format: FormatNumber;
  regions: readonly { region: string; value: number }[];
  scope: GeoScope;
}) => {
  const atlas = use(loadAtlas(scope));

  const valueById = useMemo(() => {
    const byId = new Map<string, number>();

    for (const { region, value } of regions) {
      const id = regionIdOf(region, scope, atlas.idByName);

      if (id !== null) {
        byId.set(id, (byId.get(id) ?? 0) + value);
      }
    }

    return byId;
  }, [atlas, regions, scope]);

  const definition = useMemo(() => {
    const lowest = Math.min(...valueById.values());
    const spread = Math.max(...valueById.values()) - lowest;
    const depthOf = (value: number) => (spread === 0 ? 1 : (value - lowest) / spread);
    const fit = { features: atlas.features, type: "FeatureCollection" } satisfies FeatureCollection;

    return defineChart({
      guides: false,
      marks: [
        geo.geoShape(atlas.features, {
          fill: (area) => {
            const value = valueById.get(area.properties.id);

            return value === undefined ? LAND : shadeOf(0.15 + depthOf(value) * 0.85);
          },
          key: (area) => area.properties.id,
          projection: projectionOf(scope, fit),
          stroke: BORDER,
          strokeWidth: 0.5,
        }),
      ],
      scales: { x: null, y: null },
      theme: CHART_THEME,
      tooltip: datumTooltip<Feature<Geometry, Region>>((area) => {
        const value = valueById.get(area.properties.id);

        return {
          rows: [{ label: "Value", value: value === undefined ? "None" : format(value) }],
          title: area.properties.name,
        };
      }),
    });
  }, [atlas, format, scope, valueById]);

  const ranked = regions.toSorted((left, right) => right.value - left.value).slice(0, 6);
  const top = ranked[0]?.value ?? 0;

  const nameOf = (region: string) => {
    const id = regionIdOf(region, scope, atlas.idByName);

    return (id === null ? null : regionNameOf(id, scope, atlas.nameById)) ?? region;
  };

  return (
    <div className="@container">
      <div className="grid grid-cols-1 items-center gap-4 @2xl:grid-cols-[1fr_12rem]">
        <Chart
          ariaLabel={ariaLabel}
          definition={definition}
          aspectRatio={scope === "us" ? 1.7 : 2}
        />
        <ol className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs @2xl:flex @2xl:flex-col">
          {ranked.map((entry) => (
            <li key={entry.region} className="flex flex-col gap-1">
              <span className="flex justify-between gap-2">
                <span className="truncate">{nameOf(entry.region)}</span>
                <span className="text-muted-foreground tabular-nums">{format(entry.value)}</span>
              </span>
              <span className="h-1 rounded-full bg-muted">
                <span
                  className="block h-full rounded-full"
                  style={{
                    background: CHART_PALETTE[0],
                    width: `${shareOf(entry.value, top) * 100}%`,
                  }}
                />
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
};

interface Place {
  label: string | null;
  size: number | null;
}

/** Points at latitude and longitude on a map of the world or the US, sized by a number. */
export const PointMapChart = ({
  ariaLabel,
  format,
  places,
  scope,
}: {
  ariaLabel: string;
  format: FormatNumber;
  places: readonly (Place & { latitude: number; longitude: number })[];
  scope: GeoScope;
}) => {
  const atlas = use(loadAtlas(scope));

  const definition = useMemo(() => {
    const fit = { features: atlas.features, type: "FeatureCollection" } satisfies FeatureCollection;
    const largest = Math.max(1, ...places.map((place) => place.size ?? 0));

    const points = places.map<Feature<Geometry, Place>>((place) => ({
      geometry: { coordinates: [place.longitude, place.latitude], type: "Point" },
      properties: { label: place.label, size: place.size },
      type: "Feature",
    }));

    return defineChart({
      guides: false,
      marks: [
        geo.geoShape(atlas.features, {
          fill: LAND,
          projection: projectionOf(scope, fit),
          stroke: BORDER,
          strokeWidth: 0.5,
        }),
        geo.geoShape(points, {
          fill: CHART_PALETTE[0],
          fillOpacity: 0.75,
          projection: projectionOf(scope, fit),
          r: (point) => point.properties.size ?? 0,
          rScale: (size) => (size === 0 ? 4 : 3 + Math.sqrt(size / largest) * 9),
          stroke: BORDER,
          strokeWidth: 1,
        }),
      ],
      scales: { x: null, y: null },
      theme: CHART_THEME,
      tooltip: datumTooltip<Feature<Geometry, Place | Region>>((point) => ({
        rows:
          "size" in point.properties && point.properties.size !== null
            ? [{ label: "Value", value: format(point.properties.size) }]
            : [],
        title: "label" in point.properties ? (point.properties.label ?? "") : point.properties.name,
      })),
    });
  }, [atlas, format, places, scope]);

  return (
    <Chart ariaLabel={ariaLabel} definition={definition} aspectRatio={scope === "us" ? 1.7 : 2} />
  );
};
