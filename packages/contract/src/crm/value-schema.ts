import { z } from "zod";

import { attributeRefSchema } from "./ref-schema";

/** Any JSON value. Record values, plugin config and action results travel as this. */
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

/** Whether a JSON value is text. */
export const isText = (value: JsonValue): value is string => typeof value === "string";

/** Whether a JSON value is an object (not an array, not null). */
export const isJsonObject = (value: JsonValue): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const calendarDateSchema = z.iso.date();

/**
 * Whether `text` is a calendar day written `YYYY-MM-DD` that exists ("2024-02-29" does,
 * "2023-02-29" and "2024-13-01" don't), in a year from 0001 to 9999: the calendar has no year 0,
 * and Postgres refuses one.
 */
export const isCalendarDate = (text: string) =>
  calendarDateSchema.safeParse(text).success && !text.startsWith("0000");

/**
 * Who did something: a person, the copilot, a plugin, an external agent (its API key, or an app
 * connected over OAuth: `id` is the grant, `name` "Claude via Ada"), or core.
 */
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

/** Why a value is what it is: who wrote it, from what, with which model. */
export const provenanceSchema = z.object({
  actor: actorSchema.optional(),
  evidence: z.string().max(4000).optional(),
  model: z.string().max(200).optional(),
  reasoning: z.string().max(4000).optional(),
  sources: z.array(sourceRefSchema).max(20).optional(),
});
export type Provenance = z.infer<typeof provenanceSchema>;

/**
 * One record as the grid, the record page, agents and the API see it. `id` is the canonical
 * text of the primary key (a JSON array for composite keys). `values` holds every requested
 * attribute's value keyed by attribute id.
 */
export const recordRowSchema = z.object({
  id: z.string(),
  values: z.record(z.string(), jsonValueSchema),
});
export type RecordRow = z.infer<typeof recordRowSchema>;

/**
 * Record values written by a client, keyed by attribute (id, slug or label; one attribute named
 * twice is refused).
 */
export const recordValuesInput = z
  .record(attributeRefSchema, jsonValueSchema)
  .refine((values) => Object.keys(values).length <= 500, "At most 500 values at once")
  .describe(
    'Values keyed by attribute slug (or id or label), e.g. { "name": "Acme", "employees": 40 }. null clears a value. Select attributes take an option value; references take the target record\'s id.',
  );
