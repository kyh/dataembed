"use client";

import { geoPath } from "d3-geo";
import type { FeatureCollection } from "geojson";
import { use, useMemo } from "react";

import type { Atlas } from "../../lib/geo-atlas.ts";
import { loadAtlas } from "../../lib/geo-atlas.ts";
import type { LatitudeLongitude } from "../../lib/map-area.ts";
import { mapAreaOf, projectionFor } from "../../lib/map-area.ts";
import { spreadDots } from "../../lib/nearest-dot.ts";
import type { DotFieldProps, RecordDot } from "./dot-field.tsx";
import { DotField } from "./dot-field.tsx";

/** A record at its place, `size` setting how large it draws; null where its number is missing. */
export type MapDot = LatitudeLongitude & RecordDot & { size: number | null };

const NO_OUTLINES: Atlas["features"] = [];
const LEAST_RADIUS = 3;

const radiusFor = (sized: boolean, largest: number, room: number) => {
  const most = Math.max(10, Math.min(20, room / 28));

  return (size: number | null) =>
    sized
      ? LEAST_RADIUS +
        Math.sqrt(largest > 0 ? Math.max(0, size ?? 0) / largest : 0) * (most - LEAST_RADIUS)
      : Math.max(3.5, Math.min(5.5, room / 110));
};

/**
 * Records where they are, on an outline of the US, the world, or the part of either they fill.
 * Suspends while the outline loads.
 */
export const DotMap = ({
  dots,
  sized,
  ...field
}: DotFieldProps & { dots: readonly MapDot[]; sized: boolean }) => {
  const { height, width } = field;
  const area = useMemo(() => mapAreaOf(dots), [dots]);
  const features = area.atlas === null ? NO_OUTLINES : use(loadAtlas(area.atlas)).features;

  const map = useMemo(() => {
    const outlines = { features, type: "FeatureCollection" } satisfies FeatureCollection;

    const project = projectionFor(area, outlines, {
      height,
      inset: Math.min(20, width / 50),
      width,
    });

    const radiusOf = radiusFor(
      sized,
      Math.max(0, ...dots.map(({ size }) => size ?? 0)),
      Math.min(height, width),
    );

    return {
      land: geoPath(project)(outlines) ?? "",
      placed: spreadDots(
        dots
          .flatMap((dot) => {
            const point = project([dot.longitude, dot.latitude]);

            return point === null
              ? []
              : [{ ...dot, r: radiusOf(dot.size), x: point[0], y: point[1] }];
          })
          .toSorted((a, b) => b.r - a.r),
      ),
    };
  }, [area, dots, features, height, sized, width]);

  return (
    <DotField {...field} dots={map.placed}>
      <path d={map.land} className="fill-foreground/8 stroke-background" strokeWidth={1} />
    </DotField>
  );
};
