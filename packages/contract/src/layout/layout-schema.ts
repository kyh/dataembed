/**
 * Layouts: how the sections of a page (the shell's sidebar and side panel, the home page, an
 * object's record page) are arranged. A layout is the panels its plugins declare for the
 * surface's slots, in their default places, changed by two layers (`../layer`): the `everyone`
 * layer and, above it, the `me` layer of the person viewing. Each layer reads as a delta document
 * (`./layout-layer`). Client-safe: the service, the web's edit mode and agents resolve layouts
 * with the same code.
 */
import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import { audienceSchema, layerSourceSchema } from "../layer/layer-schema";
import type { LayoutSurface } from "../plugin/slots";
import { layoutSurfaceSchema, slotIdSchema } from "../plugin/slots";
import { pluginTierSchema, qualifiedIdSchema } from "../plugin/type-id";

export const MAX_LAYOUT_SECTIONS = 100;
const MAX_LAYOUT_OPS = 50;
export const MAX_SECTION_OPTIONS_CHARS = 16_000;

/** A section id (a panel contribution): always `<pluginId>/<id>`. A rename is a new id. */
const sectionIdSchema = qualifiedIdSchema.describe("A section id, <pluginId>/<id>");

/** One section's overrides in a layer. Inert JSON. */
const layoutItemSchema = z.strictObject({
  hidden: z.boolean().optional(),
  /** Replaces the section's options whole (its schema fills the rest); stored as given. */
  options: jsonObjectSchema.optional(),
  /** Moved to another additive slot of the same surface. */
  slot: slotIdSchema.optional(),
});
export type LayoutItem = z.infer<typeof layoutItemSchema>;

/** A layer's changes. No version field: a later format reads a missing one as the first. */
export const layoutDocSchema = z
  .strictObject({
    items: z.record(sectionIdSchema, layoutItemSchema),
    /** A slot's pinned order as this layer saw it; sections it doesn't name keep theirs, after. */
    order: z.partialRecord(slotIdSchema, z.array(sectionIdSchema).max(MAX_LAYOUT_SECTIONS)),
  })
  .refine((doc) => Object.keys(doc.items).length <= MAX_LAYOUT_SECTIONS, {
    message: `A layout changes at most ${MAX_LAYOUT_SECTIONS} sections`,
  });
export type LayoutDoc = z.infer<typeof layoutDocSchema>;
export const EMPTY_LAYOUT_DOC: LayoutDoc = { items: {}, order: {} };
/** Whether a layer changes anything. */
export const isCustomized = (doc: LayoutDoc) =>
  Object.keys(doc.items).length > 0 || Object.keys(doc.order).length > 0;

const position = {
  after: sectionIdSchema.optional().describe("Place it right after this section"),
  before: sectionIdSchema.optional().describe("Place it right before this section"),
  slot: slotIdSchema.optional().describe("Move it to this slot of the page (default: where it is)"),
};
const notBoth = (op: { after?: string; before?: string }) =>
  op.after === undefined || op.before === undefined;
const NOT_BOTH_MESSAGE = "Give before or after, not both";

export const layoutOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ id: sectionIdSchema, op: z.literal("hide") }),
  z
    .strictObject({ id: sectionIdSchema, op: z.literal("show"), ...position })
    .refine(notBoth, NOT_BOTH_MESSAGE),
  z
    .strictObject({ id: sectionIdSchema, op: z.literal("move"), ...position })
    .refine(notBoth, NOT_BOTH_MESSAGE),
  z.strictObject({ id: sectionIdSchema, op: z.literal("configure"), options: jsonObjectSchema }),
  z.strictObject({
    id: sectionIdSchema
      .optional()
      .describe("Undo only this section's changes in this layer; omit to undo them all"),
    op: z.literal("reset"),
  }),
]);
export type LayoutOp = z.infer<typeof layoutOpSchema>;

const surfaceField = layoutSurfaceSchema.describe(
  "shell: the sidebar and the side panel; home: the home page; record: an object's record page (give object)",
);
const objectField = objectRefSchema
  .optional()
  .describe("The object whose record page it is (surface record only)");
const targetsObject = ({ object, surface }: { object?: string; surface: LayoutSurface }) =>
  (surface === "record") === (object !== undefined);
const TARGET_MESSAGE = {
  message: "A record page names its object; the shell and home don't",
  path: ["object"],
};

export const layoutTargetInput = z
  .object({ object: objectField, surface: surfaceField })
  .refine(targetsObject, TARGET_MESSAGE);
export type LayoutTarget = z.infer<typeof layoutTargetInput>;

const opsField = z.array(layoutOpSchema).min(1).max(MAX_LAYOUT_OPS).describe("Applied in order");

export const updateLayoutInput = z
  .object({ object: objectField, ops: opsField, surface: surfaceField })
  .refine(targetsObject, TARGET_MESSAGE);
export type UpdateLayoutInput = z.infer<typeof updateLayoutInput>;

export const saveLayoutForEveryoneInput = z
  .object({
    object: objectField,
    ops: opsField
      .optional()
      .describe("Applied to everyone's layout, in order, after what promote saves"),
    promote: z
      .union([z.literal(true), z.array(sectionIdSchema).min(1).max(MAX_LAYOUT_SECTIONS)])
      .optional()
      .describe(
        "true: every change of yours to this page becomes everyone's; or the sections whose changes do. Yours then follow everyone's",
      ),
    surface: surfaceField,
  })
  .refine(targetsObject, TARGET_MESSAGE)
  .refine((input) => input.ops !== undefined || input.promote !== undefined, {
    message: "Give ops, promote, or both",
  });
export type SaveLayoutForEveryoneInput = z.infer<typeof saveLayoutForEveryoneInput>;

/**
 * Whether a declared section can show here: `plugin_off` while its plugin is off, `not_applicable`
 * where its `when` doesn't hold (the object lacks the field types it needs).
 */
const contributionStateSchema = z.enum(["available", "plugin_off", "not_applicable"]);
export type ContributionState = z.infer<typeof contributionStateSchema>;

const layoutDiagnosticCodeSchema = z.enum([
  /** A layer names an id no plugin declares for this surface (kept, not shown). */
  "UNKNOWN_SECTION",
  /** A layer names a section whose plugin is off (kept, not shown). */
  "PLUGIN_OFF",
  /** A layer names a section whose `when` doesn't hold here (kept, not shown). */
  "NOT_APPLICABLE",
  /** A stored slot isn't an additive slot of this surface (ignored). */
  "WRONG_SLOT",
  /** Stored options fail the section's schema (the layer below's apply). */
  "OPTIONS_INVALID",
]);
export type LayoutDiagnosticCode = z.infer<typeof layoutDiagnosticCodeSchema>;

/** Something a stored layer says that resolving it couldn't apply as written. */
const layoutDiagnosticSchema = z.object({
  code: layoutDiagnosticCodeSchema,
  id: z.string(),
  layer: audienceSchema,
  message: z.string(),
});
export type LayoutDiagnostic = z.infer<typeof layoutDiagnosticSchema>;

/** A panel declared for the surface's slots, as resolving a layout reads it. */
const layoutContributionInfoSchema = z.object({
  default: z.object({ order: z.number(), placed: z.boolean(), slot: slotIdSchema }),
  description: z.string().nullable(),
  icon: iconNameSchema,
  id: z.string(),
  /** JSON Schema of its options (input side); null when it takes none (a workspace plugin's). */
  optionsSchema: jsonObjectSchema.nullable(),
  /** A bundled plugin, or one the workspace made: the reader's own version, or everyone's. */
  plugin: z.discriminatedUnion("origin", [
    z.object({
      id: z.string(),
      name: z.string(),
      origin: z.literal("bundled"),
      tier: pluginTierSchema,
    }),
    z.object({
      audience: audienceSchema,
      id: z.string(),
      name: z.string(),
      origin: z.literal("workspace"),
    }),
  ]),
  /**
   * The last tie-break: a bundled plugin's place in BUNDLED_MANIFESTS, then the workspace's
   * plugins after them, oldest first.
   */
  rank: z.number(),
  state: contributionStateSchema,
  title: z.string(),
});
export type LayoutContributionInfo = z.infer<typeof layoutContributionInfoSchema>;

const resolvedSectionSchema = z.object({
  /** The layer that hid it; null when it shows (or is merely unavailable). */
  hiddenBy: layerSourceSchema.nullable(),
  icon: iconNameSchema,
  id: z.string(),
  /** Effective options: the winning layer's, parsed by its schema (defaults filled). */
  options: jsonObjectSchema,
  /** The layer whose options apply (agents read it to know whose change they'd override). */
  optionsFrom: layerSourceSchema,
  pluginId: z.string(),
  /** The highest layer that changes it (item or pinned order): edit mode's "Set by" badge. */
  setBy: layerSourceSchema,
  /** Placed, not hidden, its plugin on and its `when` holding. */
  shown: z.boolean(),
  state: contributionStateSchema,
  title: z.string(),
});
export type ResolvedSection = z.infer<typeof resolvedSectionSchema>;

const resolvedSlotSchema = z.object({
  /** Exclusive slots: the first shown section; null when none shows (always null for additive slots). */
  occupant: z.string().nullable(),
  /** Placed sections in order, shown or not (edit mode shows them all). */
  sections: z.array(resolvedSectionSchema),
  slot: slotIdSchema,
});
export type ResolvedSlot = z.infer<typeof resolvedSlotSchema>;

const layoutLayerSchema = z.object({
  /** The layer changes something here (the viewer's: a change of theirs still in force). */
  customized: z.boolean(),
  doc: layoutDocSchema,
});
export type LayoutLayer = z.infer<typeof layoutLayerSchema>;

export const layoutSchema = z.object({
  contributions: z.array(layoutContributionInfoSchema),
  diagnostics: z.array(layoutDiagnosticSchema),
  layers: z.record(audienceSchema, layoutLayerSchema),
  /** The record page's object (by its slug the web keys the read); null for shell and home. */
  object: z.object({ id: z.string(), labelPlural: z.string(), slug: z.string() }).nullable(),
  /** Placed nowhere, placeable here ("Add section"), plugin_off ones included. */
  offered: z.array(z.string()),
  slots: z.array(resolvedSlotSchema),
  surface: layoutSurfaceSchema,
});
export type Layout = z.infer<typeof layoutSchema>;
