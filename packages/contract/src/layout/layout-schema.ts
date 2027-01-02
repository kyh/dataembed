import { z } from "zod";

import { iconNameSchema } from "../icon.ts";
import { audienceSchema, layerSourceSchema } from "../layer/layer-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import type { LayoutSurface, PlaceId } from "../plugin/places.ts";
import { layoutSurfaceSchema, placeIdSchema } from "../plugin/places.ts";
import { pluginTierSchema, qualifiedIdSchema } from "../plugin/type-id.ts";
import { contributionStateSchema } from "../plugin/when.ts";
import { themeSummarySchema } from "../theme/theme-schema.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";

export const MAX_LAYOUT_SECTIONS = 100;
const MAX_LAYOUT_OPS = 50;
export const MAX_SECTION_OPTIONS_CHARS = 16_000;

const sectionIdSchema = qualifiedIdSchema.describe("A section id, <pluginId>/<id>");

export const themeIdSchema = qualifiedIdSchema.describe(
  "A theme's id, <pluginId>/<id>, as layouts_get's themes give it",
);

const shellFrameSchema = z
  .enum(["page", "editor"])
  .describe(
    "page: the page alone, full screen, over the chat bar; editor: the rail, sidebars, tabs and toolbars around it",
  );

export type ShellFrame = z.infer<typeof shellFrameSchema>;

const layoutItemSchema = z.strictObject({
  hidden: z.boolean().optional(),
  options: jsonObjectSchema.optional(),
  place: placeIdSchema.optional(),
});

export type LayoutItem = z.infer<typeof layoutItemSchema>;

/** Unset keys dropped, so documents compare equal whatever wrote them. */
export const compactItem = ({ hidden, options, place }: LayoutItem) => ({
  ...(hidden !== undefined && { hidden }),
  ...(options !== undefined && { options }),
  ...(place !== undefined && { place }),
});

const sectionFields = {
  items: z.record(sectionIdSchema, layoutItemSchema),
  order: z
    .partialRecord(placeIdSchema, z.array(sectionIdSchema).max(MAX_LAYOUT_SECTIONS))
    .describe("Sections it doesn't name keep their places, after"),
};

const SECTIONS_LIMIT = {
  message: `A layout changes at most ${MAX_LAYOUT_SECTIONS} sections`,
};

const withinSections = (doc: { items: Readonly<Record<string, LayoutItem>> }) =>
  Object.keys(doc.items).length <= MAX_LAYOUT_SECTIONS;

/** A page's sections as a workspace document holds them: where each goes, hidden, its options. */
export const layoutSectionsSchema = z
  .strictObject(sectionFields)
  .refine(withinSections, SECTIONS_LIMIT);

export const layoutDocSchema = z
  .strictObject({
    ...sectionFields,
    frame: shellFrameSchema.optional(),
    theme: themeIdSchema.optional(),
  })
  .refine(withinSections, SECTIONS_LIMIT);

export type LayoutDoc = z.infer<typeof layoutDocSchema>;

export const EMPTY_LAYOUT_DOC: LayoutDoc = { items: {}, order: {} };

/** The frame is how the page is seen, not a change to the arrangement, so it doesn't count. */
export const isCustomized = (doc: LayoutDoc) =>
  Object.keys(doc.items).length > 0 || Object.keys(doc.order).length > 0 || doc.theme !== undefined;

const position = {
  after: sectionIdSchema.optional().describe("Place it right after this section"),
  before: sectionIdSchema.optional().describe("Place it right before this section"),
  place: placeIdSchema
    .optional()
    .describe("Move it to this place of the page (default: where it is)"),
};

/** Whether a show or move says where the section goes; a show that doesn't leaves it in place. */
export const placesSection = (op: { after?: string; before?: string; place?: PlaceId }) =>
  op.place !== undefined || op.before !== undefined || op.after !== undefined;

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
  z.strictObject({
    id: sectionIdSchema,
    op: z.literal("configure"),
    options: jsonObjectSchema.describe(
      "The section's options, replacing its current ones, as layouts_get's optionsSchemas gives them; fields by slug",
    ),
  }),
  z.strictObject({
    id: sectionIdSchema
      .optional()
      .describe(
        "Undo only this section's changes, or by a theme's id its pick, in this layer; omit to undo them all",
      ),
    op: z.literal("reset"),
  }),
  z
    .strictObject({ id: themeIdSchema, op: z.literal("theme") })
    .describe("Pick the theme the whole app wears (surface shell only)"),
  z
    .strictObject({ frame: shellFrameSchema, op: z.literal("frame") })
    .describe("Pick what shows around the page (surface shell only)"),
]);

export type LayoutOp = z.infer<typeof layoutOpSchema>;

const surfaceField = layoutSurfaceSchema.describe(
  "shell: the rail, the sidebars, the chat bar, the frame and the theme; home: the home page; record: an object's record page (give object)",
);

const objectField = objectRefSchema
  .optional()
  .describe("The object whose record page it is (surface record only)");

export const LAYOUT_PAGE_MESSAGE = "A record page names its object; the shell and home don't";

/** Null when a record page names no object, or the shell or home names one. */
export const layoutPageOf = ({ object, surface }: { object?: string; surface: LayoutSurface }) => {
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
        "true: every change of yours to this page becomes everyone's; or the sections (or the theme) whose changes do. Yours then follow everyone's",
      ),
    surface: surfaceField,
  })
  .refine(namesItsPage, TARGET_MESSAGE)
  .refine((input) => input.ops !== undefined || input.promote !== undefined, {
    error: "Give ops, promote, or both",
  });

export type SaveLayoutForEveryoneInput = z.infer<typeof saveLayoutForEveryoneInput>;

const layoutDiagnosticCodeSchema = z.enum([
  "UNKNOWN_SECTION",
  "UNKNOWN_THEME",
  "PLUGIN_OFF",
  "NOT_APPLICABLE",
  "WRONG_PLACE",
  "OPTIONS_INVALID",
]);

export type LayoutDiagnosticCode = z.infer<typeof layoutDiagnosticCodeSchema>;

const layoutDiagnosticSchema = z.object({
  code: layoutDiagnosticCodeSchema,
  id: z.string(),
  layer: layerSourceSchema,
  message: z.string(),
});

export type LayoutDiagnostic = z.infer<typeof layoutDiagnosticSchema>;

const layoutContributionSummarySchema = z.object({
  default: z.object({ order: z.number(), placed: z.boolean(), place: placeIdSchema }),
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
  rank: z.number(),
  state: contributionStateSchema,
  title: z.string(),
});

export type LayoutContributionSummary = z.infer<typeof layoutContributionSummarySchema>;

const resolvedSectionSchema = z.object({
  hiddenBy: layerSourceSchema.nullable(),
  icon: iconNameSchema,
  id: z.string(),
  options: jsonObjectSchema,
  optionsFrom: layerSourceSchema,
  pluginId: z.string(),
  setBy: layerSourceSchema,
  shown: z.boolean(),
  state: contributionStateSchema,
  title: z.string(),
});

export type ResolvedSection = z.infer<typeof resolvedSectionSchema>;

const resolvedPlaceSchema = z.object({
  occupant: z.string().nullable(),
  sections: z.array(resolvedSectionSchema),
  place: placeIdSchema,
});

export type ResolvedPlace = z.infer<typeof resolvedPlaceSchema>;

const layoutLayerSchema = z.object({
  customized: z.boolean(),
  doc: layoutDocSchema,
});

const resolvedThemeSchema = themeSummarySchema.extend({ setBy: layerSourceSchema });

export type ResolvedTheme = z.infer<typeof resolvedThemeSchema>;

export const layoutSchema = z.object({
  contributions: z.array(layoutContributionSummarySchema),
  diagnostics: z.array(layoutDiagnosticSchema),
  frame: shellFrameSchema.nullable().describe("Null on home and record pages"),
  layers: z.record(audienceSchema, layoutLayerSchema),
  object: z.object({ id: z.string(), labelPlural: z.string(), slug: z.string() }).nullable(),
  offered: z.array(z.string()),
  places: z.array(resolvedPlaceSchema),
  surface: layoutSurfaceSchema,
  theme: resolvedThemeSchema
    .nullable()
    .describe("The theme the app wears and which layer picked it; null on home and record pages"),
  themes: z.array(themeSummarySchema).describe("Every theme a theme op can pick (surface shell)"),
});

export type Layout = z.infer<typeof layoutSchema>;
