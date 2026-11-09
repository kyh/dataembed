import { z } from "zod";

export const LAYOUT_SURFACES = ["shell", "home", "record"] as const;
export const layoutSurfaceSchema = z.enum(LAYOUT_SURFACES);
export type LayoutSurface = z.infer<typeof layoutSurfaceSchema>;

interface SlotSpec {
  /** exclusive: only the first shown section shows (the occupant). */
  cardinality: "additive" | "exclusive";
  description: string;
  surface: LayoutSurface;
  title: string;
}

/**
 * A slot ships only when a core plugin fills it. View types are not slots: a view's type picks its
 * renderer.
 */
export const SLOTS = {
  "home.main": {
    cardinality: "additive",
    description: "Sections of the workspace home page, top to bottom.",
    surface: "home",
    title: "Home",
  },
  "record.aside": {
    cardinality: "additive",
    description: "Sections in the record page's left column, under its title.",
    surface: "record",
    title: "Record sidebar",
  },
  "record.tabs": {
    cardinality: "additive",
    description: "The record page's tabs, left to right; the first shown opens by default.",
    surface: "record",
    title: "Record tabs",
  },
  "shell.aside": {
    cardinality: "exclusive",
    description:
      "The panel docked on the right of every page, opened from the page header (⌘J): the first shown section; hide it to have none.",
    surface: "shell",
    title: "Side panel",
  },
  "shell.sidebar": {
    cardinality: "additive",
    description: "Sections of the workspace sidebar, top to bottom.",
    surface: "shell",
    title: "Sidebar",
  },
} as const satisfies Record<string, SlotSpec>;
export type SlotId = keyof typeof SLOTS;

/** In catalog order, since the object's keys are sorted; the test holds it to them. */
export const SLOT_IDS = [
  "shell.sidebar",
  "shell.aside",
  "home.main",
  "record.aside",
  "record.tabs",
] as const satisfies readonly SlotId[];
export const slotIdSchema = z.enum(SLOT_IDS);
export type RecordSlotId = Extract<SlotId, `record.${string}`>;

export const slotsOf = (surface: LayoutSurface): readonly SlotId[] =>
  SLOT_IDS.filter((slot) => SLOTS[slot].surface === surface);

export const isAdditiveSlot = (slot: SlotId): boolean => SLOTS[slot].cardinality === "additive";
