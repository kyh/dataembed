import { geoAlbersUsa, geoEqualEarth, geoMercator } from "d3-geo";
import type { FeatureCollection, MultiPoint } from "geojson";

import type { AtlasName } from "./geo-atlas.ts";
import { isInUs } from "./us-border.ts";

export interface LatitudeLongitude {
  latitude: number;
  longitude: number;
}

/** What a map shows: every outline of its atlas, or only the corner its places fill. */
export interface MapArea {
  /** Null where the places are so close together that the outlines are too rough to draw. */
  atlas: AtlasName | null;
  /** The corner's south-west and north-east, `[longitude, latitude]`; null: all of it. */
  corner: readonly [readonly [number, number], readonly [number, number]] | null;
}

const US_SPAN = { latitude: 12, longitude: 20 };
const WORLD_SPAN = { latitude: 40, longitude: 60 };
const LONE_SPAN = 4;
const OUTLINED_SPAN = 1.5;

/** Whether a pair of numbers is a place on Earth; (0, 0) is how a missing one is often stored. */
export const isPlace = ({ latitude, longitude }: LatitudeLongitude) =>
  Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude !== 0 || longitude !== 0);

/**
 * The map that suits some places: the US when they're all in it, else the world; and only the
 * corner they fill when that's a small part of either.
 */
export const mapAreaOf = (places: readonly LatitudeLongitude[]) => {
  const albers = geoAlbersUsa();

  const inUs =
    places.length > 0 &&
    places.every((place) => isInUs(place) && albers([place.longitude, place.latitude]) !== null);

  const latitudes = places.map(({ latitude }) => latitude);
  const longitudes = places.map(({ longitude }) => longitude);
  const [south, north] = [Math.min(...latitudes), Math.max(...latitudes)];
  const [west, east] = [Math.min(...longitudes), Math.max(...longitudes)];
  const nearby = inUs ? "us" : "nearby";
  const limit = inUs ? US_SPAN : WORLD_SPAN;

  if (places.length === 0 || north - south > limit.latitude || east - west > limit.longitude) {
    return { atlas: inUs ? "us" : "world", corner: null } satisfies MapArea;
  }

  const span = Math.max(north - south, east - west);
  const spare = span === 0 ? LONE_SPAN / 2 : 0;

  return {
    atlas: span === 0 || span >= OUTLINED_SPAN ? nearby : null,
    corner: [
      [west - spare, south - spare],
      [east + spare, north + spare],
    ],
  } satisfies MapArea;
};

/** The projection that fits an area in a box, `inset` from its edges. */
export const projectionFor = (
  area: MapArea,
  outlines: FeatureCollection,
  { height, inset, width }: { height: number; inset: number; width: number },
) => {
  const box = [
    [inset, inset],
    [Math.max(inset + 1, width - inset), Math.max(inset + 1, height - inset)],
  ] satisfies [[number, number], [number, number]];

  if (area.corner === null) {
    return (area.atlas === "us" ? geoAlbersUsa() : geoEqualEarth()).fitExtent(box, outlines);
  }

  const corner = {
    coordinates: area.corner.map(([longitude, latitude]) => [longitude, latitude]),
    type: "MultiPoint",
  } satisfies MultiPoint;

  return geoMercator()
    .fitExtent(box, corner)
    .clipExtent([
      [0, 0],
      [width, height],
    ]);
};
