/**
 * The workspace's activity: who changed what (records, views, layers and the schema), and the
 * notes left on records. Each entry is a kind and that kind's body, stored as the `activity` row's
 * `kind` and `payload` and parsed back together (`activityEntrySchema`). The log is best effort:
 * it is written after the change committed, so an entry may be missing, never a change.
 */
import { z } from "zod";

import { jsonValueSchema, provenanceSchema } from "../crm/value-schema";
import { audienceSchema, layerFieldsSchema, layerTargetSchema } from "../layer/layer-schema";

/** The kinds of entry about one record: a record's timeline and the feed show these. */
export const RECORD_ACTIVITY_KINDS = [
  "record_created",
  "record_updated",
  "record_deleted",
  "comment",
] as const;
export const recordActivityKindSchema = z.enum(RECORD_ACTIVITY_KINDS);
export type RecordActivityKind = z.infer<typeof recordActivityKindSchema>;

export const ACTIVITY_KINDS = [
  ...RECORD_ACTIVITY_KINDS,
  "layer_updated",
  "view_created",
  "view_updated",
  "view_deleted",
  "schema_changed",
] as const;
export const activityKindSchema = z.enum(ACTIVITY_KINDS);
export type ActivityKind = z.infer<typeof activityKindSchema>;

/** A field a create set. */
const createdValueSchema = z.object({ after: jsonValueSchema, attributeId: z.string() });

/**
 * A field a write changed, before → after, with the evidence for the new value when the writer
 * gave it (an AI fill's sources and reasoning).
 */
export const recordChangeSchema = z.object({
  after: jsonValueSchema,
  attributeId: z.string(),
  before: jsonValueSchema,
  provenance: provenanceSchema.optional(),
});
export type RecordChange = z.infer<typeof recordChangeSchema>;

/** A record entry's kind and what that kind records. A delete keeps no copy of the row. */
export const recordActivityEntrySchema = z.discriminatedUnion("kind", [
  z.object({ changes: z.array(createdValueSchema), kind: z.literal("record_created") }),
  z.object({ changes: z.array(recordChangeSchema), kind: z.literal("record_updated") }),
  z.object({ kind: z.literal("record_deleted") }),
  z.object({ kind: z.literal("comment"), message: z.string() }),
]);
export type RecordActivityBody = z.infer<typeof recordActivityEntrySchema>;

/** A view's own fields (its type and config are layered): what a rename or a move changed. */
const viewFieldsSchema = z.object({
  name: z.string().optional(),
  position: z.number().int().optional(),
});

/**
 * An entry's kind and what that kind records. A layer change keeps each changed path's entry
 * before and after (`LayerDelta`); a Just-me one (`audience: "me"`) is shown only to its owner. A
 * view delete keeps the view and its layers, so its undo brings both back. A schema change keeps
 * the statements it ran.
 */
export const activityEntrySchema = z.discriminatedUnion("kind", [
  ...recordActivityEntrySchema.options,
  z.object({
    after: layerFieldsSchema,
    audience: audienceSchema,
    before: layerFieldsSchema,
    kind: z.literal("layer_updated"),
    target: layerTargetSchema,
  }),
  z.object({ kind: z.literal("view_created"), name: z.string(), viewId: z.uuid() }),
  z.object({
    after: viewFieldsSchema,
    before: viewFieldsSchema,
    kind: z.literal("view_updated"),
    viewId: z.uuid(),
  }),
  z.object({
    kind: z.literal("view_deleted"),
    layers: z.array(z.object({ fields: layerFieldsSchema, userId: z.string().nullable() })),
    view: z.object({
      createdBy: z.string().nullable(),
      id: z.uuid(),
      name: z.string(),
      position: z.number().int(),
    }),
  }),
  z.object({
    kind: z.literal("schema_changed"),
    statements: z.array(z.string()).min(1),
    summary: z.string(),
  }),
]);
export type ActivityBody = z.infer<typeof activityEntrySchema>;

/** What an entry of `K` stores besides its kind: the `activity` row's `payload`. */
export type ActivityPayload<K extends ActivityKind = ActivityKind> = K extends ActivityKind
  ? Omit<Extract<ActivityBody, { kind: K }>, "kind">
  : never;
