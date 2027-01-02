import { z } from "zod";

export const LAYOUT_SURFACES = ["shell", "home", "record"] as const;
export const layoutSurfaceSchema = z.enum(LAYOUT_SURFACES);

export type LayoutSurface = z.infer<typeof layoutSurfaceSchema>;

interface PlaceSpec {
  /** exclusive: only the first shown section shows (the occupant). */
  cardinality: "additive" | "exclusive";
  description: string;
  surface: LayoutSurface;
  title: string;
}

/**
 * A place ships only when a core plugin fills it. View types are not places: a view's type picks its
 * renderer.
 */
export const PLACES = {
  home: {
    cardinality: "additive",
    description: "Sections of the workspace home page, top to bottom.",
    surface: "home",
    title: "Home",
  },
  "record.side": {
    cardinality: "additive",
    description: "Sections in the record page's side column, right of its tabs.",
    surface: "record",
    title: "Record side",
  },
  "record.tabs": {
    cardinality: "additive",
    description: "The record page's tabs, left to right; the first shown opens by default.",
    surface: "record",
    title: "Record tabs",
  },
  bar: {
    cardinality: "exclusive",
    description:
      "The chat bar at the bottom center of every page, its conversation opening over the page (⌘J): the first shown section; hide it to have only search.",
    surface: "shell",
    title: "Bar",
  },
  rail: {
    cardinality: "additive",
    description:
      "Buttons in the rail, the window's left column, top to bottom: links that open a page, not a sidebar.",
    surface: "shell",
    title: "Rail",
  },
  sidebar: {
    cardinality: "additive",
    description:
      "The sidebars: each shown section is a button in the rail and the sidebar it opens, one open at a time.",
    surface: "shell",
    title: "Sidebar",
  },
} as const satisfies Record<string, PlaceSpec>;

export type PlaceId = keyof typeof PLACES;

/** In catalog order, since the object's keys are sorted; the test holds it to them. */
export const PLACE_IDS = [
  "rail",
  "sidebar",
  "bar",
  "home",
  "record.side",
  "record.tabs",
] as const satisfies readonly PlaceId[];

export const placeIdSchema = z.enum(PLACE_IDS);

export type RecordPlaceId = {
  [Place in PlaceId]: (typeof PLACES)[Place]["surface"] extends "record" ? Place : never;
}[PlaceId];

export const placesOf = (surface: LayoutSurface) =>
  PLACE_IDS.filter((place) => PLACES[place].surface === surface);

/** A record page's places: only their panels see a record, so only they take a `when`. */
export const isRecordPlace = (place: PlaceId): place is RecordPlaceId =>
  PLACES[place].surface === "record";

export const recordPlaceIdSchema = placeIdSchema.extract(PLACE_IDS.filter(isRecordPlace));

export const WHEN_NEEDS_RECORD_PLACE = `Only a record page's panels (${recordPlaceIdSchema.options.join(", ")}) take a when`;

export type AdditivePlaceId = {
  [Place in PlaceId]: (typeof PLACES)[Place]["cardinality"] extends "additive" ? Place : never;
}[PlaceId];

export const isAdditivePlace = (place: PlaceId): place is AdditivePlaceId =>
  PLACES[place].cardinality === "additive";
