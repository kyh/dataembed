import { z } from "zod";

import { attributeSchema } from "../crm/attribute-schema";
import { RELATION_KINDS } from "../data-source/data-source-schema";
import { crmObjectSchema } from "./object-schema";

export const FOREIGN_KEY_ACTIONS = [
  "no_action",
  "restrict",
  "cascade",
  "set_null",
  "set_default",
] as const;

const foreignKeyActionSchema = z.enum(FOREIGN_KEY_ACTIONS);

export type ForeignKeyAction = z.infer<typeof foreignKeyActionSchema>;

export const TRIGGER_EVENTS = ["insert", "update", "delete", "truncate"] as const;

export const POLICY_COMMANDS = ["all", "select", "insert", "update", "delete"] as const;

const indexSchema = z.object({
  columns: z
    .array(z.string())
    .describe("Key columns in order; an expression's text where the index is on one"),
  include: z.array(z.string()),
  method: z.string(),
  name: z.string(),
  predicate: z.string().nullable().describe("A partial index's WHERE"),
  primary: z.boolean(),
  unique: z.boolean(),
});

export type TableIndex = z.infer<typeof indexSchema>;

const constraintSchema = z.discriminatedUnion("type", [
  z.object({ columns: z.array(z.string()), name: z.string(), type: z.literal("primary_key") }),
  z.object({ columns: z.array(z.string()), name: z.string(), type: z.literal("unique") }),
  z.object({
    columns: z.array(z.string()),
    name: z.string(),
    onDelete: foreignKeyActionSchema,
    onUpdate: foreignKeyActionSchema,
    references: z.object({
      columns: z.array(z.string()),
      object: z
        .string()
        .nullable()
        .describe("The slug of the target table's object, when the workspace has one"),
      schema: z.string(),
      table: z.string(),
    }),
    type: z.literal("foreign_key"),
  }),
  z.object({ expression: z.string(), name: z.string(), type: z.literal("check") }),
  z.object({ definition: z.string(), name: z.string(), type: z.literal("exclusion") }),
]);

export type TableConstraint = z.infer<typeof constraintSchema>;

const triggerSchema = z.object({
  definition: z.string(),
  enabled: z.boolean(),
  events: z.array(z.enum(TRIGGER_EVENTS)),
  function: z.string(),
  level: z.enum(["row", "statement"]),
  name: z.string(),
  timing: z.enum(["before", "after", "instead_of"]),
});

export type TableTrigger = z.infer<typeof triggerSchema>;

const policySchema = z.object({
  command: z.enum(POLICY_COMMANDS),
  name: z.string(),
  permissive: z.boolean(),
  roles: z.array(z.string()),
  using: z.string().nullable(),
  withCheck: z.string().nullable(),
});

export type TablePolicy = z.infer<typeof policySchema>;

const columnEnumSchema = z.object({
  column: z.string(),
  type: z.string(),
  values: z.array(z.string()),
});

/** Read from the catalogs as they are now: at most 500 of each list. */
export const tableStructureSchema = z.object({
  constraints: z.array(constraintSchema),
  /** Columns whose type is an enum, through a domain or as an array's element too. */
  enums: z.array(columnEnumSchema),
  indexes: z.array(indexSchema),
  kind: z.enum(RELATION_KINDS),
  rowLevelSecurity: z.object({
    enabled: z.boolean(),
    forced: z.boolean(),
    policies: z.array(policySchema),
  }),
  schema: z.string(),
  table: z.string(),
  triggers: z.array(triggerSchema),
});

export type TableStructure = z.infer<typeof tableStructureSchema>;

/** Every object with its fields, as the schema diagram draws them. */
export const objectDiagramSchema = z.object({
  objects: z.array(z.object({ attributes: z.array(attributeSchema), object: crmObjectSchema })),
});

export type ObjectDiagram = z.infer<typeof objectDiagramSchema>;
