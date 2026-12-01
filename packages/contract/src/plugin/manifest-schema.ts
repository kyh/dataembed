import { z } from "zod";

import { iconNameSchema } from "../icon.ts";
import type { PlaceId, RecordPlaceId } from "./places.ts";
import { recordPlaceIdSchema } from "./places.ts";
import { localIdSchema, pluginIdSchema, workspacePluginIdSchema } from "./type-id.ts";
import { contributionWhenSchema } from "./when.ts";

export const pluginIdentitySchema = z.strictObject({
  description: z.string().trim().min(1).max(280).describe("What it adds, in a sentence or two"),
  icon: iconNameSchema,
  /** Unique; namespaces the plugin's contributions (`ws-pipeline/chart`). */
  id: z.union([pluginIdSchema, workspacePluginIdSchema]),
  name: z.string().trim().min(1).max(60),
});

export type PluginIdentity = z.infer<typeof pluginIdentitySchema>;

export const recordPanelDeclarationSchema = z.strictObject({
  default: z
    .strictObject({ order: z.number().int().min(0).max(1000) })
    .optional()
    .describe('Placed by default at this order; omitted, it is only offered in "Add section"'),
  description: z.string().trim().min(1).max(280).optional(),
  icon: iconNameSchema,
  /** Local id; the full id follows `contributionId`. */
  id: localIdSchema,
  place: recordPlaceIdSchema,
  title: z.string().trim().min(1).max(60),
  when: contributionWhenSchema.optional(),
});

type RecordPanelDeclaration = z.infer<typeof recordPanelDeclarationSchema>;

/** `when?: never` keeps a condition off every other place's panel at compile time too. */
export type PanelDeclaration =
  | RecordPanelDeclaration
  | (Omit<RecordPanelDeclaration, "place" | "when"> & {
      place: Exclude<PlaceId, RecordPlaceId>;
      when?: never;
    });
