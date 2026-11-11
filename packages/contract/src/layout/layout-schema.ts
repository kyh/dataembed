// Client-safe: the service, the web's edit mode and agents resolve layouts with the same code.
import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import { iconNameSchema } from "../icon";
import { audienceSchema, layerSourceSchema } from "../layer/layer-schema";
import type { LayoutSurface, SlotId } from "../plugin/slots";
import { layoutSurfaceSchema, slotIdSchema } from "../plugin/slots";
import { pluginTierSchema, qualifiedIdSchema } from "../plugin/type-id";
import { contributionStateSchema } from "../plugin/when";

export const MAX_LAYOUT_SECTIONS = 100;
const MAX_LAYOUT_OPS = 50;
export const MAX_SECTION_OPTIONS_CHARS = 16_000;

/** A rename is a new id. */
const sectionIdSchema = qualifiedIdSchema.describe("A section id, <pluginId>/<id>");

const layoutItemSchema = z.strictObject({
  hidden: z.boolean().optional(),
  /** Replaces the section's options whole (its schema fills the rest). */
  options: jsonObjectSchema.optional(),
  slot: slotIdSchema.optional(),
});
export type LayoutItem = z.infer<typeof layoutItemSchema>;

/** Unset keys dropped, so documents compare equal whatever wrote them. */
export const compactItem = ({ hidden, options, slot }: LayoutItem) => ({
  ...(hidden !== undefined && { hidden }),
  ...(options !== undefined && { options }),
  ...(slot !== undefined && { slot }),
});

/** No version field: a later format reads a missing one as the first. */
export const layoutDocSchema = z
  .strictObject({
    items: z.record(sectionIdSchema, layoutItemSchema),
    /** Sections it doesn't name keep their places, after. */
    order: z.partialRecord(slotIdSchema, z.array(sectionIdSchema).max(MAX_LAYOUT_SECTIONS)),
  })
  .refine((doc) => Object.keys(doc.items).length <= MAX_LAYOUT_SECTIONS, {
    message: `A layout changes at most ${MAX_LAYOUT_SECTIONS} sections`,
  });
export type LayoutDoc = z.infer<typeof layoutDocSchema>;
export const EMPTY_LAYOUT_DOC: LayoutDoc = { items: {}, order: {} };
export const isCustomized = (doc: LayoutDoc) =>
  Object.keys(doc.items).length > 0 || Object.keys(doc.order).length > 0;

const position = {
  after: sectionIdSchema.optional().describe("Place it right after this section"),
  before: sectionIdSchema.optional().describe("Place it right before this section"),
  slot: slotIdSchema.optional().describe("Move it to this slot of the page (default: where it is)"),
};
/** Whether a show or move says where the section goes; a show that doesn't leaves it in place. */
export const placesSection = (op: { after?: string; before?: string; slot?: SlotId }) =>
  op.slot !== undefined || op.before !== undefined || op.after !== undefined;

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

/** The page a layout is for; on the wire it stays flat (`LayoutTarget`), for agents. */
export type LayoutPage =
  | { object: string; surface: "record" }
  | { surface: Exclude<LayoutSurface, "record"> };
export const LAYOUT_PAGE_MESSAGE = "A record page names its object; the shell and home don't";

/** Null when a record page names no object, or the shell or home names one. */
export const layoutPageOf = ({
  object,
  surface,
}: {
  object?: string;
  surface: LayoutSurface;
}): LayoutPage | null => {
  if (surface === "record") {
    return object === undefined ? null : { object, surface };
  }
  return object === undefined ? { surface } : null;
};
const namesItsPage = (target: { object?: string; surface: LayoutSurface }) =>
  layoutPageOf(target) !== null;
const TARGET_MESSAGE = { message: LAYOUT_PAGE_MESSAGE, path: ["object"] };

export const layoutTargetInput = z
  .object({ object: objectField, surface: surfaceField })
  .refine(namesItsPage, TARGET_MESSAGE);
export type LayoutTarget = z.infer<typeof layoutTargetInput>;

const opsField = z.array(layoutOpSchema).min(1).max(MAX_LAYOUT_OPS).describe("Applied in order");

export const updateLayoutInput = z
  .object({ object: objectField, ops: opsField, surface: surfaceField })
  .refine(namesItsPage, TARGET_MESSAGE);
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
  .refine(namesItsPage, TARGET_MESSAGE)
  .refine((input) => input.ops !== undefined || input.promote !== undefined, {
    message: "Give ops, promote, or both",
  });
export type SaveLayoutForEveryoneInput = z.infer<typeof saveLayoutForEveryoneInput>;

// A layer item naming an unknown, off or inapplicable section is kept, not shown; a wrong slot is
// ignored; invalid options give way to the layer below's.
const layoutDiagnosticCodeSchema = z.enum([
  "UNKNOWN_SECTION",
  "PLUGIN_OFF",
  "NOT_APPLICABLE",
  "WRONG_SLOT",
  "OPTIONS_INVALID",
]);
export type LayoutDiagnosticCode = z.infer<typeof layoutDiagnosticCodeSchema>;

const layoutDiagnosticSchema = z.object({
  code: layoutDiagnosticCodeSchema,
  id: z.string(),
  layer: audienceSchema,
  message: z.string(),
});
export type LayoutDiagnostic = z.infer<typeof layoutDiagnosticSchema>;

const layoutContributionInfoSchema = z.object({
  default: z.object({ order: z.number(), placed: z.boolean(), slot: slotIdSchema }),
  description: z.string().nullable(),
  icon: iconNameSchema,
  id: z.string(),
  optionsSchema: jsonObjectSchema.nullable(),
  plugin: z.discriminatedUnion("origin", [
    z.object({
      id: z.string(),
      name: z.string(),
      origin: z.literal("bundled"),
      tier: pluginTierSchema,
    }),
    z.object({
      id: z.string(),
      name: z.string(),
      origin: z.literal("workspace"),
    }),
  ]),
  /** Last tie-break: BUNDLED_MANIFESTS order, then the workspace's plugins, oldest first. */
  rank: z.number(),
  state: contributionStateSchema,
  title: z.string(),
});
export type LayoutContributionInfo = z.infer<typeof layoutContributionInfoSchema>;

const resolvedSectionSchema = z.object({
  hiddenBy: layerSourceSchema.nullable(),
  icon: iconNameSchema,
  id: z.string(),
  options: jsonObjectSchema,
  /** Agents read it to know whose change they'd override. */
  optionsFrom: layerSourceSchema,
  pluginId: z.string(),
  setBy: layerSourceSchema,
  shown: z.boolean(),
  state: contributionStateSchema,
  title: z.string(),
});
export type ResolvedSection = z.infer<typeof resolvedSectionSchema>;

const resolvedSlotSchema = z.object({
  /** An exclusive slot's first shown section; always null for additive slots. */
  occupant: z.string().nullable(),
  sections: z.array(resolvedSectionSchema),
  slot: slotIdSchema,
});
export type ResolvedSlot = z.infer<typeof resolvedSlotSchema>;

const layoutLayerSchema = z.object({
  customized: z.boolean(),
  doc: layoutDocSchema,
});

export const layoutSchema = z.object({
  contributions: z.array(layoutContributionInfoSchema),
  diagnostics: z.array(layoutDiagnosticSchema),
  layers: z.record(audienceSchema, layoutLayerSchema),
  object: z.object({ id: z.string(), labelPlural: z.string(), slug: z.string() }).nullable(),
  offered: z.array(z.string()),
  slots: z.array(resolvedSlotSchema),
  surface: layoutSurfaceSchema,
});
export type Layout = z.infer<typeof layoutSchema>;
