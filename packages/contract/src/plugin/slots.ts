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
  "record.sidebar": {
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
  "shell.sidePanel": {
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
  "shell.sidePanel",
  "home.main",
  "record.sidebar",
  "record.tabs",
] as const satisfies readonly SlotId[];

export const slotIdSchema = z.enum(SLOT_IDS);

export type RecordSlotId = {
  [Slot in SlotId]: (typeof SLOTS)[Slot]["surface"] extends "record" ? Slot : never;
}[SlotId];

export const slotsOf = (surface: LayoutSurface) =>
  SLOT_IDS.filter((slot) => SLOTS[slot].surface === surface);

/** A record page's slots: only their panels see a record, so only they take a `when`. */
export const isRecordSlot = (slot: SlotId): slot is RecordSlotId =>
  SLOTS[slot].surface === "record";

export const recordSlotIdSchema = slotIdSchema.extract(SLOT_IDS.filter(isRecordSlot));

export const WHEN_NEEDS_RECORD_SLOT = `Only a record page's panels (${recordSlotIdSchema.options.join(", ")}) take a when`;

export type AdditiveSlotId = {
  [Slot in SlotId]: (typeof SLOTS)[Slot]["cardinality"] extends "additive" ? Slot : never;
}[SlotId];

export const isAdditiveSlot = (slot: SlotId): slot is AdditiveSlotId =>
  SLOTS[slot].cardinality === "additive";
