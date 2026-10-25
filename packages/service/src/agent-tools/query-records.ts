import { z } from "zod";

import { listRecords } from "../crm/records";
import { defineAgentTool } from "./agent-tool";
import { compactRecord, LIST_TEXT_LIMIT } from "./compact";
import { openObjectIndex } from "./object-index";
import {
  attributeReference,
  filterInput,
  objectReference,
  sortsInput,
  toFilterGroup,
  toSortItems,
} from "./references";

/** Agents page through at most this many records per call. */
export const MAX_QUERY_LIMIT = 50;
const DEFAULT_QUERY_LIMIT = 20;

const queryRecordsInput = z.object({
  attributes: z
    .array(attributeReference)
    .max(50)
    .optional()
    .describe("Only return these attributes (default: every visible attribute)"),
  cursor: z
    .string()
    .max(4000)
    .optional()
    .describe("`nextCursor` from the previous page, to continue the same query"),
  filter: filterInput.optional(),
  limit: z.number().int().min(1).max(MAX_QUERY_LIMIT).default(DEFAULT_QUERY_LIMIT),
  object: objectReference,
  search: z
    .string()
    .max(200)
    .optional()
    .describe("Free text matched (case-insensitively) across the object's text attributes"),
  sorts: sortsInput.optional(),
  viewId: z
    .uuid()
    .optional()
    .describe(
      "Start from a saved view's filter, sorts and search (filter/sorts/search override it)",
    ),
});

export const queryRecords = defineAgentTool({
  description: [
    "Lists records of one object, optionally filtered, searched and sorted, a page at a time (at most 50).",
    'Filter conditions name attributes by slug with an operator from describe_workspace\'s filterOperators, e.g. { attribute: "industry", operator: "inArray", value: ["software"] }.',
    "Returns each record's id, label, app path and non-empty values by slug, the total (an estimate when `exact` is false) and `nextCursor` for the next page.",
    "Prefer a precise filter over paging through everything.",
  ].join(" "),
  effects: { destructive: false, idempotent: true, openWorld: false, writes: false },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const selected = input.attributes?.map((reference) => index.resolve(reference));
    const requested =
      selected && index.labelAttribute && !selected.includes(index.labelAttribute)
        ? [...selected, index.labelAttribute]
        : selected;
    const page = await listRecords(workspace, {
      attributeIds: requested?.map((attribute) => attribute.id),
      cursor: input.cursor,
      filter: input.filter ? toFilterGroup(index, input.filter) : undefined,
      limit: input.limit,
      object: index.object.id,
      search: input.search,
      sorts: input.sorts ? toSortItems(index, input.sorts) : undefined,
      viewId: input.viewId,
    });
    return {
      nextCursor: page.nextCursor,
      object: index.object.slug,
      records: page.rows.map((row) =>
        compactRecord(index, row, {
          attributes: selected,
          referenceLabels: page.referenceLabels,
          textLimit: LIST_TEXT_LIMIT,
        }),
      ),
      total: page.total,
    };
  },
  inputSchema: queryRecordsInput,
  label: (input) => `Query ${input.object}`,
  name: "query_records",
  scope: "records:read",
  title: "Query records",
});
