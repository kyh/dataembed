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

/** Lifecycle of an overlay (AI / plugin) cell. Column-backed cells have no status. */
export const CELL_STATUSES = ["idle", "queued", "running", "done", "failed"] as const;
export const cellStatusSchema = z.enum(CELL_STATUSES);
export type CellStatus = z.infer<typeof cellStatusSchema>;

export const sourceRefSchema = z.object({
  title: z.string().max(500).optional(),
  /** http(s) only: sources are written by AI and plugins and rendered as links. */
  url: z.url({ protocol: /^https?$/u }).max(2000),
});
export type SourceRef = z.infer<typeof sourceRefSchema>;

/** Why an overlay value is what it is: who wrote it, from what, with which model. */
export const provenanceSchema = z.object({
  actor: actorSchema.optional(),
  evidence: z.string().max(4000).optional(),
  model: z.string().max(200).optional(),
  reasoning: z.string().max(4000).optional(),
  sources: z.array(sourceRefSchema).max(20).optional(),
});
export type Provenance = z.infer<typeof provenanceSchema>;

/** What every cell write sets: the cell's status, and its error. */
const cellWriteStatusFields = {
  attributeId: z.string(),
  error: z.string().nullable().optional(),
  recordId: z.string(),
  status: cellStatusSchema,
};

/**
 * One overlay cell write (`setCells`). With a `value`, it sets the value and its provenance
 * (what describes the value; `null` stores none, left out it names the writer) along with the
 * status. Without one, it sets only the status (marking a cell `queued`, `running` or `failed`
 * keeps its value), and names no provenance: provenance describes a value, so a status-only write
 * naming one, `null` included, doesn't parse. A key set to `undefined` counts as left out.
 */
export const cellWriteSchema = z.union([
  z.object({
    ...cellWriteStatusFields,
    provenance: provenanceSchema.nullable().optional(),
    value: jsonValueSchema,
  }),
  z.strictObject({
    ...cellWriteStatusFields,
    provenance: z.undefined().optional(),
    value: z.undefined().optional(),
  }),
]);
export type CellWrite = z.output<typeof cellWriteSchema>;

export interface CellMeta {
  error: string | null;
  provenance: Provenance | null;
  status: CellStatus;
  updatedAt: string;
}

/**
 * One record as the grid, the record page, agents and the API see it. `id` is the canonical
 * text of the primary key (a JSON array for composite keys). `values` holds every requested
 * attribute's value keyed by attribute id; `cells` carries status/provenance for overlay
 * attributes only.
 */
export interface RecordRow {
  cells: Record<string, CellMeta>;
  id: string;
  values: Record<string, JsonValue>;
}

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
