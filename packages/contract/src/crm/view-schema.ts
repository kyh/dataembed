import { z } from "zod";

import { filterGroupSchema, sortListSchema } from "./filter-schema";

export const viewColumnSchema = z.object({
  attributeId: z.uuid(),
  hidden: z.boolean().default(false),
  pinned: z.enum(["left", "right"]).optional(),
  width: z.number().int().min(40).max(1200).optional(),
});
export type ViewColumn = z.infer<typeof viewColumnSchema>;

export const rowHeightSchema = z.enum(["short", "medium", "tall", "extra-tall"]);
export type RowHeight = z.infer<typeof rowHeightSchema>;

/**
 * A saved table view, persisted whole as jsonb. Column order is array order; attributes not
 * listed render after the listed ones, visible. Unknown attribute ids are dropped on read.
 */
export const viewConfigSchema = z.object({
  columns: z
    .array(viewColumnSchema)
    .max(500)
    .default([])
    .refine(
      (columns) => new Set(columns.map((column) => column.attributeId)).size === columns.length,
      "Each attribute can appear in a view once",
    ),
  filter: filterGroupSchema.default({ conditions: [], join: "and" }),
  rowHeight: rowHeightSchema.default("short"),
  search: z.string().max(200).default(""),
  sorts: sortListSchema.default([]),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;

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
