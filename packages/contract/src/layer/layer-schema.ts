// A layer is a sparse map from field path to value; a path it leaves out inherits the one below.
import { z } from "zod";

import type { JsonValue } from "../crm/value-schema";
import { jsonValueSchema } from "../crm/value-schema";
import { workspacePluginIdSchema } from "../plugin/type-id";

export const AUDIENCES = ["everyone", "me"] as const;
export const audienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof audienceSchema>;
export const layerSourceSchema = z.enum(["default", ...AUDIENCES]);
export type LayerSource = z.infer<typeof layerSourceSchema>;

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

/** A view's 500 columns and its other parts fit. */
export const MAX_LAYER_PATHS = 600;

export const layerPathSchema = z
  .string()
  .max(200)
  .regex(/^[a-z][A-Za-z]*(?::\S+)?$/u, "Expected a name, or <name>:<key>");

/**
 * `base`, on a Just-me entry only, is the Everyone value it was set over. Once Everyone holds
 * another, the entry is stale: a deliberate Everyone change wins over the clicks made before it.
 */
export const layerEntrySchema = z.strictObject({
  base: jsonValueSchema.optional(),
  value: jsonValueSchema,
});
export type LayerEntry = z.infer<typeof layerEntrySchema>;

export const layerFieldsSchema = z
  .record(layerPathSchema, layerEntrySchema)
  .refine((fields) => Object.keys(fields).length <= MAX_LAYER_PATHS, {
    message: `A layer sets at most ${MAX_LAYER_PATHS} paths`,
  });
export type LayerFields = z.infer<typeof layerFieldsSchema>;

export type LayerValues = Record<string, JsonValue>;

export type Layers = Record<Audience, LayerFields>;

/** A path both set and reset is set. */
export interface LayerChange {
  reset?: readonly string[];
  set?: Readonly<LayerValues>;
}

export interface LayerDelta {
  after: LayerFields;
  before: LayerFields;
}

export interface LayerInfo {
  customized: boolean;
  mine: string[];
}
