// Record entries are written after the change commits (best effort): one may be missing, never
// a change.
import { z } from "zod";

import { storedAttributeConfigSchema } from "../crm/attribute-schema";
import { objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { actorSchema, jsonValueSchema, provenanceSchema } from "../crm/value-schema";
import { audienceSchema, layerFieldsSchema, layerTargetSchema } from "../layer/layer-schema";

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
  "attribute_updated",
  "object_updated",
] as const;
export const activityKindSchema = z.enum(ACTIVITY_KINDS);
export type ActivityKind = z.infer<typeof activityKindSchema>;

const createdValueSchema = z.object({ after: jsonValueSchema, attributeId: z.string() });

export const recordChangeSchema = z.object({
  after: jsonValueSchema,
  attributeId: z.string(),
  before: jsonValueSchema,
  provenance: provenanceSchema.optional(),
});
export type RecordChange = z.infer<typeof recordChangeSchema>;

/** Then values are cleared, layer settings too: a filter can quote a customer's values. */
export const ACTIVITY_VALUES_KEPT_DAYS = 90;

/** A cleared entry keeps what it changed (fields, a layer's target, a view), not the values. */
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

const clearedChangeSchema = z.object({ attributeId: z.string() });

/** A delete keeps no copy of the row. */
export const recordActivityBodySchema = z.discriminatedUnion("kind", [
  clearable(
    { changes: z.array(createdValueSchema), kind: z.literal("record_created") },
    { changes: z.array(clearedChangeSchema), kind: z.literal("record_created") },
  ),
  clearable(
    { changes: z.array(recordChangeSchema), kind: z.literal("record_updated") },
    { changes: z.array(clearedChangeSchema), kind: z.literal("record_updated") },
  ),
  z.object({ kind: z.literal("record_deleted") }),
  z.object({ kind: z.literal("comment"), message: z.string() }),
]);

const viewFieldsSchema = z.object({
  name: z.string().optional(),
  position: z.number().int().optional(),
});
export type ViewFields = z.infer<typeof viewFieldsSchema>;

const attributeFieldsSchema = z.object({
  config: storedAttributeConfigSchema.optional(),
  description: z.string().nullable().optional(),
  isHidden: z.boolean().optional(),
  label: z.string().optional(),
  position: z.number().int().optional(),
});
export type AttributeFields = z.infer<typeof attributeFieldsSchema>;

/** Not its key: it's set once (objects.setKey, irreversible), so there's no before to restore. */
const objectFieldsSchema = z.object({
  description: z.string().nullable().optional(),
  icon: z.string().optional(),
  isHidden: z.boolean().optional(),
  labelAttributeId: z.uuid().nullable().optional(),
  labelPlural: z.string().optional(),
  labelSingular: z.string().optional(),
  position: z.number().int().optional(),
});
export type ObjectFields = z.infer<typeof objectFieldsSchema>;

const deletedViewSchema = z.object({
  createdBy: z.string().nullable(),
  id: z.uuid(),
  name: z.string(),
  position: z.number().int(),
});

/**
 * A view delete keeps the view and its layers, so its undo brings both back. An import batch
 * keeps no values, so it is never undone. A Just-me entry (`audience: "me"`) shows only to its owner.
 */
export const activityBodySchema = z.discriminatedUnion("kind", [
  ...recordActivityBodySchema.options,
  clearable(
    {
      after: layerFieldsSchema,
      audience: audienceSchema,
      before: layerFieldsSchema,
      kind: z.literal("layer_updated"),
      target: layerTargetSchema,
    },
    { audience: audienceSchema, kind: z.literal("layer_updated"), target: layerTargetSchema },
  ),
  z.object({ kind: z.literal("view_created"), name: z.string(), viewId: z.uuid() }),
  z.object({
    after: viewFieldsSchema,
    before: viewFieldsSchema,
    kind: z.literal("view_updated"),
    viewId: z.uuid(),
  }),
  clearable(
    {
      kind: z.literal("view_deleted"),
      layers: z.array(z.object({ fields: layerFieldsSchema, userId: z.string().nullable() })),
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
    audience: audienceSchema,
    kind: z.literal("plugin_deleted"),
    name: z.string(),
    pluginId: z.string(),
  }),
  z.object({
    after: attributeFieldsSchema,
    attributeId: z.uuid(),
    before: attributeFieldsSchema,
    kind: z.literal("attribute_updated"),
    name: z.string(),
  }),
  z.object({
    after: objectFieldsSchema,
    before: objectFieldsSchema,
    kind: z.literal("object_updated"),
    name: z.string(),
  }),
]);
export type ActivityBody = z.infer<typeof activityBodySchema>;

type ClearedKind = Extract<ActivityBody, { cleared: true }>["kind"];

/** Total by type: a clearable kind left out would not compile, where it would keep its values forever. */
// oxlint-disable-next-line sort-keys -- the order the index predicate lists the kinds in
const CLEARED_KINDS: Record<ClearedKind, true> = {
  record_created: true,
  record_updated: true,
  layer_updated: true,
  view_deleted: true,
};

/** The index `activity_uncleared_idx` is built from these, in this order. */
export const CLEARED_ACTIVITY_KINDS: readonly string[] = Object.keys(CLEARED_KINDS);

/** Only the prune clears: a `cleared` key logged, even false, would keep the entry's values forever. */
type Logged<T> = T extends { cleared: true } ? never : Omit<T, "cleared">;
export type LoggedActivityBody = Logged<ActivityBody>;

type WithoutKind<T> = T extends unknown ? Omit<T, "kind"> : never;
/** As stored: every kind's kept and cleared forms. */
export type ActivityPayload = WithoutKind<ActivityBody>;

export type RecordActivityBody = Extract<LoggedActivityBody, { kind: RecordActivityKind }>;

export type ImportActivityBody = Extract<LoggedActivityBody, { kind: "records_imported" }>;

/** Logged with the change, in our own database, unlike record entries. */
export type ConfigActivityBody = Extract<
  LoggedActivityBody,
  {
    kind:
      | "attribute_updated"
      | "layer_updated"
      | "object_updated"
      | "view_created"
      | "view_deleted"
      | "view_updated";
  }
>;

export const UNDO_REFUSAL_CODES = [
  "final",
  "cleared",
  "no_change",
  "plugin_deleted",
  "forbidden",
] as const;
export type UndoRefusalCode = (typeof UNDO_REFUSAL_CODES)[number];

const undoneBySchema = z.object({ actorName: z.string(), createdAt: z.string(), id: z.string() });
export type UndoneBy = z.infer<typeof undoneBySchema>;

/** `undoable` promises the log and the caller's permission; a change since is found only by undoing. */
export const undoStateSchema = z.discriminatedUnion("state", [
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
    revertsId: z.string().nullable(),
    undo: undoStateSchema,
    viewName: z.string().nullable(),
  }),
  activityBodySchema,
);
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

export const MAX_ACTIVITY_PAGE = 200;

/** Shared by the feed panel's read and the page's prefetch, so they hit one cache entry. */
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

export const commentInput = z.object({
  message: z.string().trim().min(1).max(10_000),
  object: objectRefSchema,
  recordId: recordIdSchema,
});
