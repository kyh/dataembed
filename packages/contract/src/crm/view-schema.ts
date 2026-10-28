import { z } from "zod";

import {
  filterConditionSchema,
  filterGroupSchema,
  filterJoinSchema,
  sortListSchema,
} from "./filter-schema";
import { attributeRefSchema } from "./ref-schema";

export const viewColumnSchema = z.object({
  attributeId: attributeRefSchema,
  hidden: z.boolean().default(false),
  pinned: z.enum(["left", "right"]).optional(),
  width: z.number().int().min(40).max(1200).optional(),
});
export type ViewColumn = z.infer<typeof viewColumnSchema>;

export const rowHeightSchema = z.enum(["short", "medium", "tall", "extra-tall"]);
export type RowHeight = z.infer<typeof rowHeightSchema>;

const viewColumnsSchema = z
  .array(viewColumnSchema)
  .max(500)
  .refine(
    (columns) => new Set(columns.map((column) => column.attributeId)).size === columns.length,
    "Each attribute can appear in a view once",
  );

/**
 * A saved table view, persisted whole as jsonb with attribute ids (a view's input may name
 * attributes by slug or label; the service stores their ids). Column order is array order;
 * attributes not listed render after the listed ones, visible. Unknown attribute ids are dropped
 * on read.
 */
export const viewConfigSchema = z.object({
  columns: viewColumnsSchema.default([]),
  filter: filterGroupSchema.default({ conditions: [], join: "and" }),
  rowHeight: rowHeightSchema.default("short"),
  search: z.string().max(200).default(""),
  sorts: sortListSchema.default([]),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;

/**
 * A change to a view's config: what it names replaces the stored part, and the rest stays
 * (`filter.join` alone keeps the conditions; columns, sorts and lists replace as a whole). No
 * part has a default, so a patch never resets what it leaves out.
 */
export const viewConfigPatchSchema = z.object({
  columns: viewColumnsSchema.optional(),
  filter: z
    .object({
      conditions: z.array(filterConditionSchema).max(50).optional(),
      join: filterJoinSchema.optional(),
    })
    .optional(),
  rowHeight: rowHeightSchema.optional(),
  search: z.string().max(200).optional(),
  sorts: sortListSchema.optional(),
});
export type ViewConfigPatch = z.infer<typeof viewConfigPatchSchema>;

export const emptyViewConfig = (): ViewConfig => ({
  columns: [],
  filter: { conditions: [], join: "and" },
  rowHeight: "short",
  search: "",
  sorts: [],
});

export interface View {
  config: ViewConfig;
  id: string;
  name: string;
  objectId: string;
  position: number;
}
