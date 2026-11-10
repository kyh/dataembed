import { z } from "zod";

import { iconNameSchema } from "../icon";
import { recordSlotIdSchema, slotIdSchema, WHEN_NEEDS_RECORD_SLOT } from "./slots";
import { localIdSchema, pluginIdSchema, workspacePluginIdSchema } from "./type-id";
import { contributionWhenSchema } from "./when";

export const pluginIdentitySchema = z.strictObject({
  description: z.string().trim().min(1).max(280).describe("What it adds, in a sentence or two"),
  icon: iconNameSchema,
  /** Unique; namespaces the plugin's contributions (`ws-pipeline/chart`). */
  id: z.union([pluginIdSchema, workspacePluginIdSchema]),
  name: z.string().trim().min(1).max(60),
});
export type PluginIdentity = z.infer<typeof pluginIdentitySchema>;

const panelFields = {
  default: z
    .strictObject({ order: z.number().int().min(0).max(1000) })
    .optional()
    .describe('Placed by default at this order; omitted, it is only offered in "Add section"'),
  description: z.string().trim().min(1).max(280).optional(),
  icon: iconNameSchema,
  /** Local id; the full id follows `contributionId`. */
  id: localIdSchema,
  title: z.string().trim().min(1).max(60),
};

export const recordPanelDeclarationSchema = z.strictObject({
  ...panelFields,
  slot: recordSlotIdSchema,
  when: contributionWhenSchema.optional(),
});

export const pagePanelDeclarationSchema = z.strictObject(
  { ...panelFields, slot: slotIdSchema.exclude(recordSlotIdSchema.options) },
  {
    error: (issue) =>
      issue.code === "unrecognized_keys" && issue.keys.includes("when")
        ? WHEN_NEEDS_RECORD_SLOT
        : undefined,
  },
);

export const panelDeclarationSchema = z.discriminatedUnion("slot", [
  recordPanelDeclarationSchema,
  pagePanelDeclarationSchema,
]);

/** `when?: never` keeps a condition off every other slot's panel at compile time too. */
export type PanelDeclaration =
  | z.infer<typeof recordPanelDeclarationSchema>
  | (z.infer<typeof pagePanelDeclarationSchema> & { when?: never });
