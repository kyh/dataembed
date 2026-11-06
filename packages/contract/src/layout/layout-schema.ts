/**
 * Layouts: how the sections of a page (the shell's sidebar and side panel, the home page, an
 * object's record page) are arranged. A layout is the panels its plugins declare for the
 * surface's slots, in their default places, changed by two delta documents: the `everyone` layer
 * and, above it, the `me` layer of the person viewing. Every save is a revision of its layer.
 * Client-safe: the service, the web's edit mode and agents resolve layouts with the same code.
 */
import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";
import type { Actor, JsonObject } from "../crm/value-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import type { IconName } from "../icon";
import type { LayoutSurface, SlotId } from "../plugin/slots";
import { layoutSurfaceSchema, slotIdSchema } from "../plugin/slots";
import type { PluginTier } from "../plugin/type-id";
import { qualifiedIdSchema } from "../plugin/type-id";

export const MAX_LAYOUT_SECTIONS = 100;
export const MAX_LAYOUT_OPS = 50;
export const MAX_SECTION_OPTIONS_CHARS = 16_000;
/** Revisions kept per layer: older ones are pruned, and restoring one is NOT_FOUND. */
export const LAYOUT_HISTORY_KEPT = 50;

/** A section id (a panel contribution): always `<pluginId>/<id>`. A rename is a new id. */
export const sectionIdSchema = qualifiedIdSchema.describe("A section id, <pluginId>/<id>");

export const AUDIENCES = ["everyone", "me"] as const;
export const audienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof audienceSchema>;
/** Where a section's place, visibility or options come from: its declaration, or a layer. */
export type LayerSource = "default" | Audience;

/** One section's overrides in a layer. Inert JSON. */
export const layoutItemSchema = z.strictObject({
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

/** What a revision did (inert JSON in layout_revision.change). A reset is an `update` whose ops reset. */
export const layoutChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("update"), ops: z.array(layoutOpSchema) }),
  z.object({ from: z.number().int().min(1), kind: z.literal("restore") }),
]);
export type LayoutChange = z.infer<typeof layoutChangeSchema>;

const surfaceField = layoutSurfaceSchema.describe(
  "shell: the sidebar and the side panel; home: the home page; record: an object's record page (give object)",
);
const objectField = objectRefSchema
  .optional()
  .describe("The object whose record page it is (surface record only)");
const audienceField = audienceSchema.describe(
  "everyone: the layout every member sees; me: only the person this call acts for (for a key or an app, its person)",
);
const revisionField = z
  .number()
  .int()
  .min(0)
  .describe("That layer's revision as layouts_get returned it (0 when it has no changes yet)");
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

export const updateLayoutInput = z
  .object({
    audience: audienceField,
    object: objectField,
    ops: z.array(layoutOpSchema).min(1).max(MAX_LAYOUT_OPS).describe("Applied in order"),
    revision: revisionField,
    surface: surfaceField,
  })
  .refine(targetsObject, TARGET_MESSAGE);
export type UpdateLayoutInput = z.infer<typeof updateLayoutInput>;

export const layoutHistoryInput = z
  .object({ audience: audienceField, object: objectField, surface: surfaceField })
  .refine(targetsObject, TARGET_MESSAGE);
export type LayoutHistoryInput = z.infer<typeof layoutHistoryInput>;

export const restoreLayoutInput = z
  .object({
    audience: audienceField,
    object: objectField,
    revision: revisionField,
    surface: surfaceField,
    to: z
      .number()
      .int()
      .min(1)
      .describe("The version to make current again (layouts_history lists them)"),
  })
  .refine(targetsObject, TARGET_MESSAGE);
export type RestoreLayoutInput = z.infer<typeof restoreLayoutInput>;

/**
 * Whether a declared section can show here: `plugin_off` while its plugin is off, `not_applicable`
 * where its `when` doesn't hold (the object lacks the field types it needs).
 */
export const CONTRIBUTION_STATES = ["available", "plugin_off", "not_applicable"] as const;
export type ContributionState = (typeof CONTRIBUTION_STATES)[number];

export const LAYOUT_DIAGNOSTIC_CODES = [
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
] as const;
export type LayoutDiagnosticCode = (typeof LAYOUT_DIAGNOSTIC_CODES)[number];
/** Something a stored layer says that resolving it couldn't apply as written. */
export interface LayoutDiagnostic {
  code: LayoutDiagnosticCode;
  id: string;
  layer: Audience;
  message: string;
}

/** A panel declared for the surface's slots, as resolving a layout reads it. */
export interface LayoutContributionInfo {
  default: { order: number; placed: boolean; slot: SlotId };
  description: string | null;
  icon: IconName;
  id: string;
  /** JSON Schema of its options (input side); null when it takes none. */
  optionsSchema: JsonObject | null;
  plugin: { id: string; name: string; tier: PluginTier };
  /** Its plugin's place in BUNDLED_MANIFESTS: the last tie-break. */
  rank: number;
  state: ContributionState;
  title: string;
}

export interface ResolvedSection {
  /** The layer that hid it; null when it shows (or is merely unavailable). */
  hiddenBy: LayerSource | null;
  icon: IconName;
  id: string;
  /** Effective options: the winning layer's, parsed by its schema (defaults filled). */
  options: JsonObject;
  /** The layer whose options apply (agents read it to know whose change they'd override). */
  optionsFrom: LayerSource;
  pluginId: string;
  /** The highest layer that changes it (item or pinned order): edit mode's "Set by" badge. */
  setBy: LayerSource;
  /** Placed, not hidden, its plugin on and its `when` holding. */
  shown: boolean;
  state: ContributionState;
  title: string;
}

export interface ResolvedSlot {
  /** Exclusive slots: the first shown section; null when none shows (always null for additive slots). */
  occupant: string | null;
  /** Placed sections in order, shown or not (edit mode shows them all). */
  sections: ResolvedSection[];
  slot: SlotId;
}

export interface LayoutLayer {
  customized: boolean;
  doc: LayoutDoc;
  revision: number;
}

export interface Layout {
  contributions: LayoutContributionInfo[];
  diagnostics: LayoutDiagnostic[];
  layers: Record<Audience, LayoutLayer>;
  /** The record page's object (by its slug the web keys the read); null for shell and home. */
  object: { id: string; labelPlural: string; slug: string } | null;
  /** Placed nowhere, placeable here ("Add section"), plugin_off ones included. */
  offered: string[];
  slots: ResolvedSlot[];
  surface: LayoutSurface;
}

export interface LayoutRevision {
  actor: { name: string; type: Actor["type"] };
  change: LayoutChange;
  createdAt: string;
  revision: number;
}
