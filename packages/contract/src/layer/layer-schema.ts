/**
 * Layers: how a configurable surface (a view, the shell, the home page, an object's record page,
 * a workspace plugin) is set for whoever looks at it. It resolves as its defaults, then the
 * Everyone layer, then the viewer's Just-me layer. A layer is a sparse map from a field path
 * (`sorts`, `column:<id>`, `section:<id>`) to its value; a path a layer leaves out inherits the
 * one below. Client-safe: the service, the web and agents resolve layers with the same code
 * (`./layers`).
 */
import { z } from "zod";

import type { JsonValue } from "../crm/value-schema";
import { jsonValueSchema } from "../crm/value-schema";
import { workspacePluginIdSchema } from "../plugin/type-id";

/** Whom a layer is for: every member, or only the person viewing (Just me). */
export const AUDIENCES = ["everyone", "me"] as const;
export const audienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof audienceSchema>;
/** Where a setting comes from: the surface's defaults, or a layer. */
export const layerSourceSchema = z.enum(["default", ...AUDIENCES]);
export type LayerSource = z.infer<typeof layerSourceSchema>;

/** What a layer configures: one view, one page's layout, or one workspace plugin's manifest. */
export const LAYER_TARGET_KINDS = ["view", "shell", "home", "record", "plugin"] as const;
export type LayerTargetKind = (typeof LAYER_TARGET_KINDS)[number];

export const layerTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("view"), viewId: z.uuid() }),
  z.strictObject({ kind: z.literal("shell") }),
  z.strictObject({ kind: z.literal("home") }),
  z.strictObject({ kind: z.literal("record"), objectId: z.uuid() }),
  z.strictObject({ kind: z.literal("plugin"), pluginId: workspacePluginIdSchema }),
]);
export type LayerTarget = z.infer<typeof layerTargetSchema>;

/** A layer holds at most this many paths: a view's 500 columns and its other parts fit. */
export const MAX_LAYER_PATHS = 600;

/** A field path: a name (`sorts`), or a name and the key it is kept by (`column:<attributeId>`). */
export const layerPathSchema = z
  .string()
  .max(200)
  .regex(/^[a-z][A-Za-z]*(?::\S+)?$/u, "Expected a name, or <name>:<key>");

/**
 * One path's setting. `base` is only on a Just-me entry: the Everyone value it was set over
 * (absent when Everyone set none). Once Everyone holds another value there, the entry is stale:
 * a deliberate Everyone change wins over the clicks made before it.
 */
export const layerEntrySchema = z.strictObject({
  base: jsonValueSchema.optional(),
  value: jsonValueSchema,
});
export type LayerEntry = z.infer<typeof layerEntrySchema>;

/** A stored layer: each path it sets, with its entry. */
export const layerFieldsSchema = z
  .record(layerPathSchema, layerEntrySchema)
  .refine((fields) => Object.keys(fields).length <= MAX_LAYER_PATHS, {
    message: `A layer sets at most ${MAX_LAYER_PATHS} paths`,
  });
export type LayerFields = z.infer<typeof layerFieldsSchema>;

/** Values by path, as a target's adapter reads and writes them (`../crm/view-layer`). */
export type LayerValues = Record<string, JsonValue>;

/** A target's two stored layers: Everyone's, and the viewer's Just-me (`me`). */
export type Layers = Record<Audience, LayerFields>;

/** A write to one layer: the paths to set, and the paths to reset (inherit again). Set wins. */
export interface LayerChange {
  reset?: readonly string[];
  set?: Readonly<LayerValues>;
}

/** What one write changed in a layer: each changed path's entry before and after (absent: unset). */
export interface LayerDelta {
  after: LayerFields;
  before: LayerFields;
}

/** Where a target stands for its viewer: what the customized chip and the "yours" markers read. */
export interface LayerInfo {
  /** The Everyone layer sets something: there is something to reset for everyone. */
  customized: boolean;
  /** The paths the viewer's Just-me layer sets that are in force (stale ones aren't). */
  mine: string[];
}
