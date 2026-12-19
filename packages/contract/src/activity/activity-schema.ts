import { z } from "zod";

import { storedFieldConfigSchema } from "../field/field-schema.ts";
import { audienceSchema, layerEntriesSchema, layerTargetSchema } from "../layer/layer-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { recordIdSchema } from "../record/record-ref.ts";
import { actorSchema, jsonValueSchema, provenanceSchema } from "../value/value-schema.ts";

export const RECORD_ACTIVITY_KINDS = [
  "record_created",
  "record_updated",
  "record_deleted",
  "note_added",
] as const;

const recordActivityKindSchema = z.enum(RECORD_ACTIVITY_KINDS);

export type RecordActivityKind = z.infer<typeof recordActivityKindSchema>;

export const ACTIVITY_KINDS = [
  ...RECORD_ACTIVITY_KINDS,
  "layer_updated",
  "view_created",
  "view_updated",
  "view_deleted",
  "view_published",
  "view_unpublished",
  "schema_changed",
  "records_imported",
  "records_seeded",
  "records_unseeded",
  "plugin_deleted",
  "field_updated",
  "object_updated",
  "order_updated",
  "sql_executed",
] as const;

const activityKindSchema = z.enum(ACTIVITY_KINDS);

export type ActivityKind = z.infer<typeof activityKindSchema>;

const createdValueSchema = z.object({ after: jsonValueSchema, fieldId: z.string() });

const recordChangeSchema = z.object({
  after: jsonValueSchema,
  fieldId: z.string(),
  before: jsonValueSchema,
  provenance: provenanceSchema.optional(),
});

export type RecordChange = z.infer<typeof recordChangeSchema>;

const REORDERED_LISTS = ["fields", "objects", "views"] as const;

/** Then values are cleared, layer settings too: a filter can quote a customer's values. */
export const ACTIVITY_VALUES_KEPT_DAYS = 90;

const clearable = <
  Kept extends Record<string, z.ZodType>,
  Cleared extends Record<string, z.ZodType>,
>(
  kept: Kept,
  cleared: Cleared,
) =>
  z.discriminatedUnion("cleared", [
    z.object({ ...kept, cleared: z.literal(false).optional() }),
    z.object({ ...cleared, cleared: z.literal(true) }),
  ]);

const clearedChangeSchema = z.object({ fieldId: z.string() });

const recordActivityBodySchema = z.discriminatedUnion("kind", [
  clearable(
    { changes: z.array(createdValueSchema), kind: z.literal("record_created") },
    { changes: z.array(clearedChangeSchema), kind: z.literal("record_created") },
  ),
  clearable(
    { changes: z.array(recordChangeSchema), kind: z.literal("record_updated") },
    { changes: z.array(clearedChangeSchema), kind: z.literal("record_updated") },
  ),
  z.object({ kind: z.literal("record_deleted") }),
  z.object({ kind: z.literal("note_added"), message: z.string() }),
]);

const viewSnapshotSchema = z.object({
  name: z.string().optional(),
  position: z.number().int().optional(),
});

export type ViewSnapshot = z.infer<typeof viewSnapshotSchema>;

const fieldSnapshotSchema = z.object({
  config: storedFieldConfigSchema.optional(),
  description: z.string().nullable().optional(),
  hidden: z.boolean().optional(),
  label: z.string().optional(),
  position: z.number().int().optional(),
  type: z.string().optional(),
});

export type FieldSnapshot = z.infer<typeof fieldSnapshotSchema>;

const objectSnapshotSchema = z.object({
  description: z.string().nullable().optional(),
  hidden: z.boolean().optional(),
  icon: z.string().optional(),
  labelFieldId: z.uuid().nullable().optional(),
  labelPlural: z.string().optional(),
  labelSingular: z.string().optional(),
  position: z.number().int().optional(),
});

export type ObjectSnapshot = z.infer<typeof objectSnapshotSchema>;

const deletedViewSchema = z.object({
  createdByUserId: z.string().nullable(),
  id: z.uuid(),
  name: z.string(),
  position: z.number().int(),
});

/**
 * A view delete keeps the view and its layers, so its undo brings both back. An import batch
 * keeps no values, so it is never undone; a seed keeps its records' ids, so its undo deletes them. A
 * Just-me entry (`audience: "me"`) shows only to its owner.
 */
export const activityBodySchema = z.discriminatedUnion("kind", [
  ...recordActivityBodySchema.options,
  clearable(
    {
      after: layerEntriesSchema,
      audience: audienceSchema,
      before: layerEntriesSchema,
      kind: z.literal("layer_updated"),
      target: layerTargetSchema,
    },
    { audience: audienceSchema, kind: z.literal("layer_updated"), target: layerTargetSchema },
  ),
  z.object({ kind: z.literal("view_created"), name: z.string(), viewId: z.uuid() }),
  z.object({
    after: viewSnapshotSchema,
    before: viewSnapshotSchema,
    kind: z.literal("view_updated"),
    viewId: z.uuid(),
  }),
  clearable(
    {
      kind: z.literal("view_deleted"),
      layers: z.array(z.object({ entries: layerEntriesSchema, userId: z.string().nullable() })),
      view: deletedViewSchema,
    },
    { kind: z.literal("view_deleted"), view: deletedViewSchema },
  ),
  z.object({
    kind: z.literal("schema_changed"),
    statements: z.array(z.string()).min(1),
    summary: z.string(),
  }),
  z.object({
    inserted: z.number().int(),
    kind: z.literal("records_imported"),
    skipped: z.number().int(),
    updated: z.number().int(),
  }),
  z.object({
    kind: z.literal("view_published"),
    linkId: z.uuid(),
    name: z.string(),
    viewId: z.uuid(),
  }),
  z.object({
    kind: z.literal("view_unpublished"),
    linkId: z.uuid(),
    name: z.string(),
    viewId: z.uuid(),
  }),
  z.object({
    count: z.number().int(),
    kind: z.literal("records_seeded"),
    recordIds: z.array(z.string()),
  }),
  z.object({ count: z.number().int(), kind: z.literal("records_unseeded") }),
  z.object({
    audience: audienceSchema,
    kind: z.literal("plugin_deleted"),
    name: z.string(),
    pluginId: z.string(),
  }),
  z.object({
    after: fieldSnapshotSchema,
    fieldId: z.uuid(),
    before: fieldSnapshotSchema,
    kind: z.literal("field_updated"),
    name: z.string(),
  }),
  z.object({
    after: objectSnapshotSchema,
    before: objectSnapshotSchema,
    kind: z.literal("object_updated"),
    name: z.string(),
  }),
  z.object({
    kind: z.literal("order_updated"),
    list: z.enum(REORDERED_LISTS),
    moves: z
      .array(z.object({ after: z.number().int(), before: z.number().int(), id: z.uuid() }))
      .min(1),
  }),
  z.object({
    dataSource: z.object({ id: z.string(), name: z.string() }),
    kind: z.literal("sql_executed"),
    sql: z.string(),
    statements: z
      .array(z.object({ command: z.string(), rowCount: z.number().int().nullable() }))
      .min(1),
  }),
]);

export type ActivityBody = z.infer<typeof activityBodySchema>;

type ClearedKind = Extract<ActivityBody, { cleared: true }>["kind"];

const CLEARED_KINDS: Record<ClearedKind, true> = {
  record_created: true,
  record_updated: true,
  layer_updated: true,
  view_deleted: true,
};

/** The index `activity_uncleared_index` is built from these, in this order. */
export const CLEARED_ACTIVITY_KINDS: readonly string[] = Object.keys(CLEARED_KINDS);

/** Only the prune clears: a `cleared` key logged, even false, would keep the entry's values forever. */
type Logged<T> = T extends { cleared: true } ? never : Omit<T, "cleared">;

export type LoggedActivityBody = Logged<ActivityBody>;

type WithoutKind<T> = T extends unknown
  ? keyof Omit<T, "kind"> extends never
    ? Record<string, never>
    : Omit<T, "kind">
  : never;

/** As stored: every kind's kept and cleared forms. */
export type ActivityPayload = WithoutKind<ActivityBody>;

export type RecordActivityBody = Extract<LoggedActivityBody, { kind: RecordActivityKind }>;

export type ImportActivityBody = Extract<LoggedActivityBody, { kind: "records_imported" }>;

/** Logged with the change, in our own database, unlike record entries. */
export type ConfigActivityBody = Extract<
  LoggedActivityBody,
  {
    kind:
      | "field_updated"
      | "layer_updated"
      | "object_updated"
      | "order_updated"
      | "view_created"
      | "view_deleted"
      | "view_published"
      | "view_unpublished"
      | "view_updated";
  }
>;

const UNDO_REFUSAL_CODES = [
  "final",
  "cleared",
  "no_change",
  "plugin_deleted",
  "forbidden",
] as const;

export type UndoRefusalCode = (typeof UNDO_REFUSAL_CODES)[number];

const undoneBySchema = z.object({ actorName: z.string(), createdAt: z.string(), id: z.string() });

export type UndoneBy = z.infer<typeof undoneBySchema>;

const undoStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("undoable") }),
  z.object({ by: undoneBySchema, state: z.literal("undone") }),
  z.object({ code: z.enum(UNDO_REFUSAL_CODES), reason: z.string(), state: z.literal("refused") }),
]);

export type UndoState = z.infer<typeof undoStateSchema>;

export const activityEntrySchema = z.intersection(
  z.object({
    actor: actorSchema,
    agentSessionId: z.string().nullable(),
    createdAt: z.string(),
    id: z.string(),
    objectId: z.string().nullable(),
    objectLabel: z.string().nullable(),
    recordId: z.string().nullable(),
    revertsActivityId: z.string().nullable(),
    undo: undoStateSchema,
    viewName: z.string().nullable(),
  }),
  activityBodySchema,
);

export type ActivityEntry = z.infer<typeof activityEntrySchema>;

const MAX_ACTIVITY_PAGE = 200;

/** The rows of home's feed. */
export const HOME_FEED_SIZE = 20;

const activityFeedRowSchema = z.object({
  count: z.number().int().min(1),
  entry: activityEntrySchema,
});

/** A row of home's feed: an entry, and how many in a row it stands for. */
export type ActivityFeedRow = z.infer<typeof activityFeedRowSchema>;

export const activityFeedSchema = z.object({ rows: z.array(activityFeedRowSchema) });

export const listActivityInput = z.object({
  agentSession: z
    .uuid()
    .optional()
    .describe(
      "Only what one agent session did: a job's id, or a copilot conversation's (it is told its own); entries carry it as agentSession",
    ),
  cursor: z
    .uuid()
    .optional()
    .describe("nextCursor from the previous page, to continue the same list"),
  kinds: z
    .array(activityKindSchema)
    .min(1)
    .max(ACTIVITY_KINDS.length)
    .optional()
    .describe("Only entries of these kinds"),
  limit: z.number().int().min(1).max(MAX_ACTIVITY_PAGE).default(50),
  object: objectRefSchema.optional().describe("Only entries about this object"),
  recordId: recordIdSchema.optional().describe("Only entries about this record of object"),
});

export type ListActivityInput = z.infer<typeof listActivityInput>;

export const activityPageSchema = z.object({
  entries: z.array(activityEntrySchema),
  nextCursor: z.string().nullable(),
});

export type ActivityPage = z.infer<typeof activityPageSchema>;

/** A bulk edit logs one entry per record. */
export const MAX_UNDO_ENTRIES = 500;

export const undoActivityInput = z.object({
  activityIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_UNDO_ENTRIES)
    .describe(
      "The entries to undo, all or none: the activityIds a write returned, or entries activity_list shows undoable",
    ),
});

export const activityIdsSchema = z.array(z.string());

export const addNoteInput = z.object({
  message: z
    .string()
    .trim()
    .min(1)
    .max(10_000)
    .describe("The note's text, added to the record's timeline"),
  object: objectRefSchema,
  recordId: recordIdSchema,
});
