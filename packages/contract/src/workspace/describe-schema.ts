import { z } from "zod";

import { filterVariantSchema } from "../crm/attribute-schema";
import { filterOperatorSchema } from "../crm/filter-schema";
import { objectRefSchema } from "../crm/ref-schema";
import { jsonObjectSchema } from "../crm/value-schema";
import { viewTypeStateSchema } from "../view/view-schema";
import { accessModeSchema, sourceHealthSchema } from "../data-source/data-source-schema";
import { WRITE_REFUSAL_REASONS } from "../object/object-schema";
import { actionTargetKindSchema } from "../plugin/plugin-schema";

export const describeWorkspaceInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("Describe only this object, with every one of its fields"),
});

export type DescribeWorkspaceInput = z.infer<typeof describeWorkspaceInput>;

const describedFilterSchema = z.enum([...filterVariantSchema.options, "reference"]);

const shortenedPartSchema = z.enum(["aiPrompt", "description", "options"]);

export type ShortenedPart = z.infer<typeof shortenedPartSchema>;

const describedAttributeSchema = z.object({
  aiPrompt: z.string().optional(),
  column: z.string(),
  createOnly: z.literal(true).optional(),
  currency: z.string().optional(),
  description: z.string().optional(),
  filter: describedFilterSchema.optional(),
  hidden: z.literal(true).optional(),
  label: z.string(),
  missing: z.literal(true).optional(),
  multiple: z.literal(true).optional(),
  options: z.array(z.string()).optional(),
  readOnly: z.literal(true).optional(),
  references: z.string().optional(),
  required: z.literal(true).optional(),
  slug: z.string(),
  sortable: z.literal(false).optional(),
  truncated: z.array(shortenedPartSchema).optional(),
  type: z.string(),
});

export type DescribedAttribute = z.infer<typeof describedAttributeSchema>;

const describedViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  typeState: viewTypeStateSchema.exclude(["available"]).optional(),
});

export type DescribedView = z.infer<typeof describedViewSchema>;

const describedObjectSchema = z.object({
  approxRecords: z.number().optional(),
  attributes: z.array(describedAttributeSchema),
  canCreate: z.boolean(),
  canDelete: z.boolean(),
  canUpdate: z.boolean(),
  dataSource: z.string(),
  description: z.string().optional(),
  hidden: z.literal(true).optional(),
  keyless: z.literal(true).optional(),
  labelAttribute: z.string().nullable(),
  missing: z.literal(true).optional(),
  moreAttributes: z.string().optional(),
  name: z.string(),
  singular: z.string(),
  slug: z.string(),
  table: z.string(),
  views: z.array(describedViewSchema),
  writeRefusal: z.enum(WRITE_REFUSAL_REASONS).optional(),
});

export type DescribedObject = z.infer<typeof describedObjectSchema>;

const describedViewTypeSchema = z.object({
  description: z.string(),
  options: jsonObjectSchema,
  title: z.string(),
  type: z.string(),
});

const describedDataSourceSchema = z.object({
  accessMode: accessModeSchema,
  health: sourceHealthSchema,
  name: z.string(),
  objects: z.array(z.string()),
  sample: z.literal(true).optional(),
});

export type DescribedDataSource = z.infer<typeof describedDataSourceSchema>;

const describedActionSchema = z.object({
  actionId: z.string(),
  description: z.string(),
  input: jsonObjectSchema,
  objects: z.array(z.string()).optional(),
  pluginId: z.string(),
  target: actionTargetKindSchema,
  title: z.string(),
});

export type DescribedAction = z.infer<typeof describedActionSchema>;

export const workspaceDescriptionSchema = z.object({
  /** Only for callers with the write scope. */
  actions: z.array(describedActionSchema).optional(),
  dataSources: z.array(describedDataSourceSchema),
  dateFilters: z.string(),
  nestedFilters: z.string(),
  sqlConditions: z.string(),
  /** Served once here rather than in each tool that takes a filter. */
  filterOperators: z.record(describedFilterSchema, z.array(filterOperatorSchema).readonly()),
  moreObjects: z.string().optional(),
  objects: z.array(describedObjectSchema),
  viewTypes: z.array(describedViewTypeSchema),
});

export type WorkspaceDescription = z.infer<typeof workspaceDescriptionSchema>;
