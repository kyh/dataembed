/**
 * The workspace's activity: who changed what (records, views, layers and the schema), and the
 * notes left on records. Each entry is a kind and that kind's body, stored as the `activity` row's
 * `kind` and `payload` and parsed back together (`activityBodySchema`). The log is best effort:
 * it is written after the change committed, so an entry may be missing, never a change.
 */
import { z } from "zod";

import { objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { actorSchema, jsonValueSchema, provenanceSchema } from "../crm/value-schema";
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
  "records_imported",
  "plugin_deleted",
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

/**
 * How long an entry keeps the values it logged: then they are cleared (`cleared`). A layer's
 * settings and a deleted view's go too, since a filter can quote a customer's values.
 */
export const ACTIVITY_VALUES_KEPT_DAYS = 90;

/** The kinds of entry whose values are cleared after `ACTIVITY_VALUES_KEPT_DAYS`. */
export const CLEARED_ACTIVITY_KINDS = [
  "record_created",
  "record_updated",
  "layer_updated",
  "view_deleted",
] as const satisfies readonly ActivityKind[];

/**
 * Set once the entry's values (and the evidence for them) were cleared,
 * `ACTIVITY_VALUES_KEPT_DAYS` on: a record entry's changes still name their fields, their values
 * null; a layer entry keeps its target, not its settings; a view delete keeps the view, not its
 * layers. Such an entry can't be undone.
 */
const clearedSchema = z.literal(true).optional();

/** A record entry's kind and what that kind records. A delete keeps no copy of the row. */
export const recordActivityBodySchema = z.discriminatedUnion("kind", [
  z.object({
    changes: z.array(createdValueSchema),
    cleared: clearedSchema,
    kind: z.literal("record_created"),
  }),
  z.object({
    changes: z.array(recordChangeSchema),
    cleared: clearedSchema,
    kind: z.literal("record_updated"),
  }),
  z.object({ kind: z.literal("record_deleted") }),
  z.object({ kind: z.literal("comment"), message: z.string() }),
]);
export type RecordActivityBody = z.infer<typeof recordActivityBodySchema>;

/** A view's own fields (its type and config are layered): what a rename or a move changed. */
const viewFieldsSchema = z.object({
  name: z.string().optional(),
  position: z.number().int().optional(),
});
export type ViewFields = z.infer<typeof viewFieldsSchema>;

/**
 * An entry's kind and what that kind records. A layer change keeps each changed path's entry
 * before and after (`LayerDelta`), a workspace plugin's manifest listed as its name and panels
 * (`manifestSummaryOf`); a Just-me one (`audience: "me"`) is shown only to its owner. A
 * view delete keeps the view and its layers, so its undo brings both back. A schema change keeps
 * the statements it ran. An import batch keeps what it did, one entry for the batch: no values,
 * so it is never undone. A workspace plugin's delete keeps its name, and is final.
 */
export const activityBodySchema = z.discriminatedUnion("kind", [
  ...recordActivityBodySchema.options,
  z.object({
    after: layerFieldsSchema,
    audience: audienceSchema,
    before: layerFieldsSchema,
    cleared: clearedSchema,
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
    cleared: clearedSchema,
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
  z.object({
    inserted: z.number().int(),
    kind: z.literal("records_imported"),
    skipped: z.number().int(),
    updated: z.number().int(),
  }),
  z.object({ kind: z.literal("plugin_deleted"), name: z.string(), pluginId: z.string() }),
]);
export type ActivityBody = z.infer<typeof activityBodySchema>;

/** What an entry of `K` stores besides its kind: the `activity` row's `payload`. */
export type ActivityPayload<K extends ActivityKind = ActivityKind> = K extends ActivityKind
  ? Omit<Extract<ActivityBody, { kind: K }>, "kind">
  : never;

/** An import batch's entry: what it did to the object's records, as counts. */
export type ImportActivityBody = Extract<ActivityBody, { kind: "records_imported" }>;

/** An entry about config (a view, a layer): logged with the change, in our own database. */
export type ConfigActivityBody = Extract<
  ActivityBody,
  { kind: "layer_updated" | "view_created" | "view_deleted" | "view_updated" }
>;

/** A workspace plugin's delete: logged with it, in our own database. */
export type PluginDeletedBody = Extract<ActivityBody, { kind: "plugin_deleted" }>;

/** Whether the person reading an entry may undo it now, and when not, why. */
export const undoStateSchema = z.discriminatedUnion("undoable", [
  z.object({ undoable: z.literal(true) }),
  z.object({ reason: z.string(), undoable: z.literal(false) }),
]);
export type UndoState = z.infer<typeof undoStateSchema>;

/**
 * One entry of the activity log as a reader sees it: who made the change (the `actor`, maybe an
 * agent acting for a person), when, about what (the object, the record, the view by its name now),
 * and the kind's own body. `revertsId` names the entry this one undid, `revertedBy` the one that
 * undid it, and `undo` whether the reader may undo it now.
 */
export const activityEntrySchema = z.intersection(
  z.object({
    actor: actorSchema,
    agentSessionId: z.string().nullable(),
    createdAt: z.string(),
    id: z.string(),
    objectId: z.string().nullable(),
    /** The singular label of the object the entry is about. */
    objectLabel: z.string().nullable(),
    recordId: z.string().nullable(),
    revertedBy: z
      .object({ actorName: z.string(), createdAt: z.string(), id: z.string() })
      .nullable(),
    revertsId: z.string().nullable(),
    undo: undoStateSchema,
    /** The name of the view the entry is about, while the view is there. */
    viewName: z.string().nullable(),
  }),
  activityBodySchema,
);
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

/** At most this many entries come back a page. */
export const MAX_ACTIVITY_PAGE = 200;

/** The home page's feed: the latest this many entries (its panel's read, and the page's prefetch). */
export const HOME_FEED_SIZE = 20;

export const listActivityInput = z.object({
  agentSession: z
    .uuid()
    .optional()
    .describe("Only what one agent session did (a job's, or a copilot conversation's)"),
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

/** At most this many entries are undone by one call: a bulk edit's, one per record. */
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

/** The entries a write logged (`activity.undo` takes them); none when it logged nothing. */
export const activityIdsSchema = z.array(z.string());

export const commentInput = z.object({
  message: z.string().trim().min(1).max(10_000),
  object: objectRefSchema,
  recordId: recordIdSchema,
});
