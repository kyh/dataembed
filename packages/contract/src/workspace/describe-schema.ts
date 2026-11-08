/**
 * `workspace.describe`: the workspace as an agent starts from it, in the names agent inputs take
 * (object and attribute slugs, data source names, view ids), with the help every filter needs
 * served once here rather than in each tool that takes a filter.
 */
import { z } from "zod";

import { filterVariantSchema } from "../crm/attribute-schema";
import { filterOperatorSchema } from "../crm/filter-schema";
import { objectRefSchema } from "../crm/ref-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import { viewTypeStateSchema } from "../crm/view-schema";
import { accessModeSchema, dataSourceStatusSchema } from "../data-source/data-source-schema";
import { actionTargetKindSchema } from "../plugin/plugin-schema";

export const describeWorkspaceInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("Describe only this object, with every one of its attributes"),
});
export type DescribeWorkspaceInput = z.infer<typeof describeWorkspaceInput>;

/**
 * Which operators `filterOperators` lists for an attribute: its field type's filter variant, or
 * `reference` for a reference (filtered by the ids of records it points at).
 */
const describedFilterSchema = z.enum([...filterVariantSchema.options, "reference"]);

/** The parts of an attribute the workspace overview shortens (describing its object doesn't). */
const shortenedPartSchema = z.enum(["aiPrompt", "config", "description", "options"]);
export type ShortenedPart = z.infer<typeof shortenedPartSchema>;

/** An attribute as agents name and use it. Flags are left out when they don't apply. */
const describedAttributeSchema = z.object({
  /** The prompt AI fill uses for this column, with `{{field}}` placeholders. */
  aiPrompt: z.string().optional(),
  /**
   * Its column's name in the object's table (in SQL, double-quote a name that isn't a plain
   * lowercase identifier).
   */
  column: z.string(),
  /** A plugin type's own config. */
  config: jsonValueSchema.optional(),
  /**
   * Set when a record is created, never changed after: a key column, or a column the database
   * lets dataembed insert but not update.
   */
  createOnly: z.literal(true).optional(),
  /** ISO 4217 code of a `currency` attribute. */
  currency: z.string().optional(),
  description: z.string().optional(),
  /** Which operators `filterOperators` lists for it; left out when it can't be filtered. */
  filter: describedFilterSchema.optional(),
  /** Hidden everywhere in the app; still readable and writable. */
  hidden: z.literal(true).optional(),
  label: z.string(),
  /**
   * Its column is gone from the table (a sync found it missing): it reads as empty and can't be
   * written, filtered or sorted until the column is back.
   */
  missing: z.literal(true).optional(),
  /** Holds a list of values. */
  multiple: z.literal(true).optional(),
  /** Select options as `value` or `value (label)`; values are what records store. */
  options: z.array(z.string()).optional(),
  /**
   * Can't be written: a generated or missing column, or one the object's source doesn't let
   * dataembed write (see the object's `canCreate` and `canUpdate`).
   */
  readOnly: z.literal(true).optional(),
  /** The slug of the object a reference points at; values are that object's record ids. */
  references: z.string().optional(),
  /** A record can't be created without it: its column is NOT NULL and has no default. */
  required: z.literal(true).optional(),
  slug: z.string(),
  /** Records can't be sorted by it: it is stored in dataembed, or its column is gone. */
  sortable: z.literal(false).optional(),
  /**
   * What the workspace overview shortened: its description, AI prompt or config cut at 300
   * characters, its options at 30. Describing its object (`object`) gives every part in full.
   */
  truncated: z.array(shortenedPartSchema).optional(),
  type: z.string(),
});
export type DescribedAttribute = z.infer<typeof describedAttributeSchema>;

/** A view of an object as agents name it (`viewId`, `views_update`). */
const describedViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  typeState: viewTypeStateSchema.exclude(["available"]).optional(),
});
export type DescribedView = z.infer<typeof describedViewSchema>;

const describedObjectSchema = z.object({
  /** The table's row estimate. */
  approxRecords: z.number().optional(),
  attributes: z.array(describedAttributeSchema),
  canCreate: z.boolean(),
  canDelete: z.boolean(),
  canUpdate: z.boolean(),
  /** The data source (by name) its table lives in. */
  dataSource: z.string(),
  description: z.string().optional(),
  /**
   * Left out of the sidebar, the home page and the command menu, to declutter them; still read
   * and written like any other.
   */
  hidden: z.literal(true).optional(),
  /** The attribute (slug) whose value names a record, or null. */
  labelAttribute: z.string().nullable(),
  /**
   * Its table is gone from the database (a sync found it missing): its records can't be read
   * until the table is back.
   */
  missing: z.literal(true).optional(),
  /** How many attributes were left out, and how to see them. */
  moreAttributes: z.string().optional(),
  name: z.string(),
  /** Said of objects whose records can't be opened or changed (no primary key). */
  note: z.string().optional(),
  singular: z.string(),
  slug: z.string(),
  /**
   * Its table, `schema.table` (in SQL, double-quote a part that isn't a plain lowercase
   * identifier).
   */
  table: z.string(),
  /** Its views you see, in order; `typeState` only when the type can't show (it shows as a table). */
  views: z.array(describedViewSchema),
});
export type DescribedObject = z.infer<typeof describedObjectSchema>;

/** A view type `views_create` takes, with the options a view of it takes. */
const describedViewTypeSchema = z.object({
  description: z.string(),
  /** JSON Schema (input side) of its options; attribute options name a field by slug. */
  options: jsonObjectSchema,
  title: z.string(),
  type: z.string(),
});
export type DescribedViewType = z.infer<typeof describedViewTypeSchema>;

const describedDataSourceSchema = z.object({
  accessMode: accessModeSchema,
  name: z.string(),
  /** Slugs of the objects of its tables. */
  objects: z.array(z.string()),
  /** The sample database: dataembed's, a schema of its own to try changes on. */
  sample: z.literal(true).optional(),
  status: dataSourceStatusSchema,
});
export type DescribedDataSource = z.infer<typeof describedDataSourceSchema>;

/** A plugin action an agent may run with `plugins_run_action`. */
const describedActionSchema = z.object({
  actionId: z.string(),
  /** For attribute actions: the attribute types it runs on (absent: any). */
  attributeTypes: z.array(z.string()).optional(),
  description: z.string(),
  /** JSON Schema of the action's `input`. */
  input: jsonObjectSchema,
  /** Slugs of the objects it is offered on (absent for workspace actions). */
  objects: z.array(z.string()).optional(),
  pluginId: z.string(),
  target: actionTargetKindSchema,
  title: z.string(),
});
export type DescribedAction = z.infer<typeof describedActionSchema>;

export const workspaceDescriptionSchema = z.object({
  /** The plugin actions the caller may run; only for callers with the write scope. */
  actions: z.array(describedActionSchema).optional(),
  dataSources: z.array(describedDataSourceSchema),
  /** What `isRelativeToToday` matches, and how to filter a range. */
  dateFilters: z.string(),
  /** The operators each attribute's `filter` accepts. */
  filterOperators: z.record(describedFilterSchema, z.array(filterOperatorSchema).readonly()),
  /** How many objects were left out. */
  moreObjects: z.string().optional(),
  objects: z.array(describedObjectSchema),
  /** The view types `views_create` takes here (those whose plugin is on). */
  viewTypes: z.array(describedViewTypeSchema),
});
export type WorkspaceDescription = z.infer<typeof workspaceDescriptionSchema>;
