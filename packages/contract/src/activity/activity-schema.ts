/**
 * The workspace's activity: who changed what, and the notes left on records. Each entry is a
 * kind and that kind's body, stored as the `activity` row's `kind` and `payload` and parsed back
 * together (`activityEntrySchema`). The log is best effort: it is written after the change
 * committed in the source, so an entry may be missing, never a change.
 */
import { z } from "zod";

import { jsonValueSchema, provenanceSchema } from "../crm/value-schema";

export const ACTIVITY_KINDS = [
  "record_created",
  "record_updated",
  "record_deleted",
  "comment",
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

/** An entry's kind and what that kind records. A delete keeps no copy of the row. */
export const activityEntrySchema = z.discriminatedUnion("kind", [
  z.object({ changes: z.array(createdValueSchema), kind: z.literal("record_created") }),
  z.object({ changes: z.array(recordChangeSchema), kind: z.literal("record_updated") }),
  z.object({ kind: z.literal("record_deleted") }),
  z.object({ kind: z.literal("comment"), message: z.string() }),
]);
export type ActivityBody = z.infer<typeof activityEntrySchema>;

/** What an entry of `K` stores besides its kind: the `activity` row's `payload`. */
export type ActivityPayload<K extends ActivityKind = ActivityKind> = K extends ActivityKind
  ? Omit<Extract<ActivityBody, { kind: K }>, "kind">
  : never;
