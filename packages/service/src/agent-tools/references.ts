/**
 * Agent-friendly inputs → the record service's id-keyed inputs. Agents name attributes by slug
 * (or label or id) and may send numbers or booleans as filter values; these schemas accept that,
 * and the translators resolve every name through the object's index and re-validate the result
 * with the contract's own filter schema, so the same rules apply as for every other caller.
 */
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import {
  filterGroupSchema,
  filterOperatorSchema,
  sortDirectionSchema,
} from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordValuesInput } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { badRequest } from "../crm/errors";
import type { ObjectIndex } from "./object-index";

/** An object by slug (e.g. "people") or id. */
export const objectReference = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe('Object slug (e.g. "people") or id, as listed by describe_workspace');

/** An attribute by slug, label or id. */
export const attributeReference = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('Attribute slug (e.g. "email"), label or id');

/** A record id: the primary key's text (a JSON array for composite keys). */
export const recordIdInput = z.string().min(1).max(1000).describe("Record id");

/**
 * What `isRelativeToToday` matches, exactly as the compiler does it (`relativeCondition` in
 * `datasource/postgres/compile-filter.ts`): one window of the unit, starting n units from today.
 */
export const RELATIVE_DATE_HELP =
  'isRelativeToToday takes "<n> days|weeks|months" (n may be negative) and matches one window of that unit starting n units from today: "-7 days" is the single day 7 days ago (not the last 7 days), "0 days" is today, "1 week" is the 7 days starting a week from today, "-1 month" is the month before today. For a range such as "the last 7 days", use isBetween with explicit dates [from, to].';

const scalarText = z.union([z.string().max(1000), z.number(), z.boolean()]).transform(String);

export const filterInput = z
  .object({
    conditions: z
      .array(
        z.object({
          attribute: attributeReference,
          operator: filterOperatorSchema,
          value: z
            .union([scalarText, z.array(scalarText).max(100)])
            .optional()
            .describe(
              `Text for most operators; a list for inArray/notInArray; [from, to] for isBetween (both ends included); omit for isEmpty/isNotEmpty. Dates are YYYY-MM-DD. ${RELATIVE_DATE_HELP}`,
            ),
        }),
      )
      .min(1)
      .max(20),
    join: z.enum(["and", "or"]).default("and"),
  })
  .describe("Conditions on attribute values, joined with and/or");
export type FilterInput = z.output<typeof filterInput>;

export const sortsInput = z
  .array(z.object({ attribute: attributeReference, direction: sortDirectionSchema }))
  .max(5)
  .describe("Sort order; only values stored in the table can be sorted");
export type SortsInput = z.output<typeof sortsInput>;

/** Record values keyed by attribute slug, label or id. */
export const valuesInput = z
  .record(z.string().min(1).max(200), jsonValueSchema)
  .refine((values) => Object.keys(values).length <= 200, "At most 200 values at once")
  .describe(
    'Values keyed by attribute slug, e.g. { "name": "Acme", "employees": 40 }. Use null to clear a value. Select attributes take an option value; references take the target record id.',
  );

const issueMessage = (error: z.ZodError) => {
  const [issue] = error.issues;
  if (!issue) {
    return "invalid filter";
  }
  const where = issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";
  return `${where}${issue.message}`;
};

/** A filter by attribute name → the contract's filter group (BAD_REQUEST when invalid). */
export const toFilterGroup = (index: ObjectIndex, filter: FilterInput): FilterGroup => {
  const parsed = filterGroupSchema.safeParse({
    conditions: filter.conditions.map((condition) => ({
      attributeId: index.resolve(condition.attribute).id,
      operator: condition.operator,
      value: condition.value ?? "",
    })),
    join: filter.join,
  });
  if (!parsed.success) {
    throw badRequest(`Invalid filter: ${issueMessage(parsed.error)}`);
  }
  return parsed.data;
};

export const toSortItems = (index: ObjectIndex, sorts: SortsInput): SortItem[] =>
  sorts.map((sort) => ({
    attributeId: index.resolve(sort.attribute).id,
    direction: sort.direction,
  }));

/** Values by attribute name → values by attribute id (two names for one attribute conflict). */
export const toValuesById = (
  index: ObjectIndex,
  values: Readonly<Record<string, JsonValue>>,
): RecordValuesInput => {
  const byId: RecordValuesInput = {};
  for (const [reference, value] of Object.entries(values)) {
    const attribute = index.resolve(reference);
    if (attribute.id in byId) {
      throw badRequest(`${attribute.label} is given more than once.`);
    }
    byId[attribute.id] = value;
  }
  return byId;
};
