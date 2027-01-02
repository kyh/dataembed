import type { Feature, Geometry } from "geojson";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { z } from "zod";

import type { GeoScope } from "./geo-regions.ts";
import { idByNameOf } from "./geo-regions.ts";

export interface Region {
  id: string;
  name: string;
}

export interface Atlas {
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

/** An outline file: the US states, the world's countries, or those in the detail a close-up needs. */
export type AtlasName = GeoScope | "nearby";

const readAtlas = async (name: AtlasName) => {
  switch (name) {
    case "us": {
      const file = await import("us-atlas/states-10m.json");

      return atlasOfParsed(topologySchema.safeParse(file.default), "states");
    }

    case "world": {
      const file = await import("world-atlas/countries-110m.json");

      return atlasOfParsed(topologySchema.safeParse(file.default), "countries");
    }

    case "nearby": {
      const file = await import("world-atlas/countries-50m.json");

      return atlasOfParsed(topologySchema.safeParse(file.default), "countries");
    }

    default: {
      return name satisfies never;
    }
  }
};

const atlases = new Map<AtlasName, Promise<Atlas>>();

/** An atlas, read once and kept; one that fails to load is read again when next asked for. */
// oxlint-disable-next-line typescript/promise-function-async -- use() suspends on the same promise each render, and an async function would make a new one
export const loadAtlas = (name: AtlasName) => {
  const cached = atlases.get(name);

  if (cached !== undefined) {
    return cached;
  }

  const loaded = readAtlas(name);

  atlases.set(name, loaded);
  loaded.catch(() => {
    atlases.delete(name);
  });

  return loaded;
};
