import { z } from "zod";

import { workspacePluginIdSchema } from "../plugin/type-id.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { jsonValueSchema } from "../value/value-schema.ts";

export const AUDIENCES = ["everyone", "me"] as const;
export const audienceSchema = z.enum(AUDIENCES);

export type Audience = z.infer<typeof audienceSchema>;

export const layerSourceSchema = z.enum(["default", ...AUDIENCES]);

export type LayerSource = z.infer<typeof layerSourceSchema>;

export const LAYER_TARGET_KINDS = ["view", "shell", "home", "record", "plugin", "sql"] as const;

export const layerTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("view"), viewId: z.uuid() }),
  z.strictObject({ kind: z.literal("shell") }),
  z.strictObject({ kind: z.literal("home") }),
  z.strictObject({ kind: z.literal("record"), objectId: z.uuid() }),
  z.strictObject({ kind: z.literal("plugin"), pluginId: workspacePluginIdSchema }),
  z.strictObject({ kind: z.literal("sql") }),
]);

export type LayerTarget = z.infer<typeof layerTargetSchema>;

/** A view's 500 columns and its other parts fit. */
export const MAX_LAYER_PATHS = 600;

export const layerPathSchema = z
  .string()
  .max(200)
  .regex(/^[a-z][A-Za-z]*(?::\S+)?$/u, "Expected a name, or <name>:<key>");

const layerEntrySchema = z.strictObject({
  base: jsonValueSchema.optional(),
  value: jsonValueSchema,
});

export type LayerEntry = z.infer<typeof layerEntrySchema>;

export const layerEntriesSchema = z
  .record(layerPathSchema, layerEntrySchema)
  .refine((entries) => Object.keys(entries).length <= MAX_LAYER_PATHS, {
    message: `A layer sets at most ${MAX_LAYER_PATHS} paths`,
  });

export type LayerEntries = z.infer<typeof layerEntriesSchema>;

export type LayerValues = Record<string, JsonValue>;

export type Layers = Record<Audience, LayerEntries>;

/** A path both set and reset is set. */
export interface LayerChange {
  reset?: readonly string[];
  set?: Readonly<LayerValues>;
}

export interface LayerDelta {
  after: LayerEntries;
  before: LayerEntries;
}
