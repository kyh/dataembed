import { z } from "zod";

import { attributeRefSchema } from "./ref-schema";

export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

export interface JsonObject {
  [key: string]: JsonValue;
}

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonValueSchema);

export const isText = (value: JsonValue): value is string => typeof value === "string";

export const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const calendarDateSchema = z.iso.date();

/** From year 0001: the calendar has no year 0, and Postgres refuses one. */
export const isCalendarDate = (text: string) =>
  calendarDateSchema.safeParse(text).success && !text.startsWith("0000");

/** For `oauth`, the actor's `id` is the grant. */
const actorTypeSchema = z.enum(["user", "agent", "plugin", "api_key", "oauth", "system"]);

export const actorSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: actorTypeSchema,
});
export type Actor = z.infer<typeof actorSchema>;

export const sourceRefSchema = z.object({
  title: z.string().max(500).optional(),
  /** http(s) only: sources are written by AI and plugins and rendered as links. */
  url: z.url({ protocol: /^https?$/u }).max(2000),
});
export type SourceRef = z.infer<typeof sourceRefSchema>;

export const provenanceSchema = z.object({
  actor: actorSchema.optional(),
  evidence: z.string().max(4000).optional(),
  model: z.string().max(200).optional(),
  reasoning: z.string().max(4000).optional(),
  sources: z.array(sourceRefSchema).max(20).optional(),
});
export type Provenance = z.infer<typeof provenanceSchema>;

/** `id` is the primary key's canonical text: a JSON array for a composite key. */
export const recordRowSchema = z.object({
  id: z.string(),
  values: z.record(z.string(), jsonValueSchema),
});
export type RecordRow = z.infer<typeof recordRowSchema>;

export const recordValuesInput = z
  .record(attributeRefSchema, jsonValueSchema)
  .refine((values) => Object.keys(values).length <= 500, "At most 500 values at once")
  .describe(
    'By attribute slug: { "name": "Acme", "employees": 40 }; a select takes an option value, a reference the record\'s id, null clears one',
  );
