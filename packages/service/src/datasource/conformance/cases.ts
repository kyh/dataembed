/**
 * The conformance cases: reads of the dataset (`dataset.ts`) and the literal ids each returns,
 * worked out by hand from the rows, never from a compiler. Every query runs at `NOW` (today is
 * 2024-03-15 in UTC), in UTC unless a case names a zone. Rows come back in key order unless
 * sorted (the key breaks ties).
 */
import type { FilterOperator } from "@repo/contract/crm/filter-schema";

import type { SourceCondition, SourceFilter, SourceSort } from "../source";
import { OWNER_A, OWNER_B } from "./dataset";

type ColumnCondition = Extract<SourceCondition, { kind: "column" }>;

export const condition = (
  column: string,
  operator: FilterOperator,
  value: string | string[] = "",
): ColumnCondition => ({ column, kind: "column", operator, value });

const all = (...conditions: SourceFilter["conditions"]): SourceFilter => ({
  conditions,
  join: "and",
});
const any = (...conditions: SourceFilter["conditions"]): SourceFilter => ({
  conditions,
  join: "or",
});

/** One condition on deals, the ids it keeps, and the zone it runs in when not UTC. */
export type FilterCase = readonly [ColumnCondition, readonly string[], string?];

/**
 * Every operator of each filter variant (text, number, boolean, date, multi-select, json) on the
 * deals, over the neutral types: case variants, NULLs and empty strings, mixed scales, int8 past
 * 2^53, uuids in either case, and calendar days across DST changes.
 */
export const FILTER_CASES: readonly FilterCase[] = [
  // text
  [condition("title", "iLike", "alpha"), ["1", "2"]],
  [condition("title", "iLike", "50%"), ["5"]],
  [condition("title", "notILike", "a"), ["3", "4"]],
  [condition("title", "notILike", "alpha"), ["3", "4", "5", "6", "7", "8"]],
  [condition("title", "startsWith", "beta_"), ["6"]],
  [condition("title", "endsWith", "MA"), ["7", "8"]],
  [condition("title", "eq", "alpha"), ["2"]],
  [condition("title", "ne", "alpha"), ["1", "3", "4", "5", "6", "7", "8"]],
  [condition("title", "inArray", ["Alpha", "gamma"]), ["1", "7"]],
  [condition("title", "notInArray", ["Alpha", "gamma"]), ["2", "3", "4", "5", "6", "8"]],
  [condition("title", "isEmpty"), ["3", "4"]],
  [condition("title", "isNotEmpty"), ["1", "2", "5", "6", "7", "8"]],
  // a condition without a value is left out
  [condition("title", "iLike", ""), ["1", "2", "3", "4", "5", "6", "7", "8"]],
  // number: decimal
  [condition("amount", "eq", "100.5"), ["1", "2"]],
  [condition("amount", "ne", "100.5"), ["3", "4", "5", "6", "7", "8"]],
  [condition("amount", "lt", "0"), ["7"]],
  [condition("amount", "lte", "0.001"), ["3", "5", "7"]],
  [condition("amount", "gt", "1000"), ["6"]],
  [condition("amount", "gte", "1000"), ["6", "8"]],
  [condition("amount", "isBetween", ["0", "100.5"]), ["1", "2", "3", "5"]],
  [condition("amount", "isBetween", ["", "0"]), ["3", "7"]],
  [condition("amount", "inArray", ["0", "1000"]), ["3", "8"]],
  [condition("amount", "notInArray", ["0", "1000"]), ["1", "2", "4", "5", "6", "7"]],
  [condition("amount", "isEmpty"), ["4"]],
  [condition("amount", "isNotEmpty"), ["1", "2", "3", "5", "6", "7", "8"]],
  // number: bigint, past 2^53 and at its limit
  [condition("big", "gt", "9007199254740992"), ["1", "6"]],
  [condition("big", "eq", "9223372036854775807"), ["6"]],
  [condition("big", "gte", "99999999999999999999"), []],
  [condition("big", "lt", "0"), ["3"]],
  // boolean: an empty checkbox is unchecked
  [condition("won", "eq", "true"), ["1", "4", "6"]],
  [condition("won", "eq", "false"), ["2", "3", "5", "7", "8"]],
  [condition("won", "ne", "true"), ["2", "3", "5", "7", "8"]],
  [condition("won", "ne", "false"), ["1", "4", "6"]],
  // date
  [condition("due", "eq", "2024-03-15"), ["2"]],
  [condition("due", "ne", "2024-03-15"), ["1", "3", "4", "5", "6", "7", "8"]],
  [condition("due", "lt", "2024-03-15"), ["1", "5", "8"]],
  [condition("due", "lte", "2024-03-15"), ["1", "2", "5", "8"]],
  [condition("due", "gt", "2024-03-15"), ["3", "6", "7"]],
  [condition("due", "gte", "2024-03-15"), ["2", "3", "6", "7"]],
  [condition("due", "isBetween", ["2024-03-14", "2024-03-16"]), ["1", "2", "3"]],
  [condition("due", "isBetween", ["2024-03-16", ""]), ["3", "6", "7"]],
  [condition("due", "isRelativeToToday", "-1 day"), ["1"]],
  [condition("due", "isRelativeToToday", "-1 week"), ["1", "5"]],
  [condition("due", "isRelativeToToday", "1 week"), ["6"]],
  [condition("due", "isRelativeToToday", "1 month"), ["7"]],
  [condition("due", "isRelativeToToday", "-1 month"), ["1", "5", "8"]],
  [condition("due", "isEmpty"), ["4"]],
  [condition("due", "isNotEmpty"), ["1", "2", "3", "5", "6", "7", "8"]],
  // date on a timestamp: calendar days in the query's zone, across DST changes
  [condition("closed_at", "eq", "2024-03-10"), ["1", "2"], "America/New_York"],
  [condition("closed_at", "eq", "2024-03-09"), ["6"], "America/New_York"],
  [condition("closed_at", "lt", "2024-03-09"), ["8"], "America/New_York"],
  [
    condition("closed_at", "isBetween", ["2024-03-09", "2024-03-10"]),
    ["1", "2", "6"],
    "America/New_York",
  ],
  [condition("closed_at", "eq", "2024-03-10"), ["1", "2", "6"], "Asia/Tokyo"],
  [condition("closed_at", "lte", "2024-03-10"), ["1", "2", "6", "8"], "Asia/Tokyo"],
  [condition("closed_at", "eq", "2024-03-31"), ["3"], "Europe/Paris"],
  [condition("closed_at", "gte", "2024-03-30"), ["3", "5"], "Europe/Paris"],
  [condition("closed_at", "eq", "2024-03-31"), ["5"]],
  [condition("closed_at", "ne", "2024-03-10"), ["3", "4", "5", "6", "7", "8"]],
  [condition("closed_at", "gt", "2024-03-10T07:00:00Z"), ["2", "3", "5", "7"]],
  [condition("closed_at", "isRelativeToToday", "-5 days"), ["1", "2"], "America/New_York"],
  [condition("closed_at", "isEmpty"), ["4"]],
  // uuid, in either case
  [condition("owner", "eq", OWNER_A), ["1", "5", "8"]],
  [condition("owner", "eq", OWNER_A.toUpperCase()), ["1", "5", "8"]],
  [condition("owner", "ne", OWNER_A), ["2", "3", "4", "6", "7"]],
  [condition("owner", "inArray", [OWNER_B]), ["3", "6"]],
  [condition("owner", "notInArray", [OWNER_A]), ["2", "3", "4", "6", "7"]],
  [condition("owner", "iLike", "000b"), ["3", "6"]],
  [condition("owner", "isEmpty"), ["2", "4", "7"]],
  // json
  [condition("meta", "isEmpty"), ["2", "4", "6", "8"]],
  [condition("meta", "isNotEmpty"), ["1", "3", "5", "7"]],
  [condition("meta", "iLike", "GOLD"), ["1", "5"]],
  [condition("meta", "notILike", "gold"), ["2", "3", "4", "6", "7", "8"]],
  // multi-select (a text array): overlap
  [condition("tags", "inArray", ["vip"]), ["1", "4", "6"]],
  [condition("tags", "inArray", ["cold", "hot lead"]), ["1", "5", "7"]],
  [condition("tags", "notInArray", ["vip"]), ["2", "3", "5", "7", "8"]],
  [condition("tags", "isEmpty"), ["2", "3", "8"]],
  [condition("tags", "isNotEmpty"), ["1", "4", "5", "6", "7"]],
];

/** A read of deals and the ids it returns, in order. */
export interface ListCase {
  expected: readonly string[];
  filter?: SourceFilter;
  name: string;
  search?: { columns: string[]; text: string };
  sorts?: SourceSort[];
}

const asc = (column: string): SourceSort => ({ column, direction: "asc" });
const desc = (column: string): SourceSort => ({ column, direction: "desc" });

/** Groups (nested ones included), record pushdown, search, and sorts. */
export const LIST_CASES: readonly ListCase[] = [
  {
    expected: ["1", "2", "4", "6"],
    filter: any(condition("title", "eq", "alpha"), condition("won", "eq", "true")),
    name: "an or-joined filter",
  },
  {
    // amount ≥ 100: 1, 2, 6, 8; vip: 1, 4, 6; due in the week before today: 1, 5.
    expected: ["1", "6"],
    filter: all(
      condition("amount", "gte", "100"),
      any(condition("tags", "inArray", ["vip"]), condition("due", "isRelativeToToday", "-1 week")),
    ),
    name: "a nested group",
  },
  {
    // Unchecked: 2, 3, 5, 7, 8; under 1: 3, 5, 7; no due date: 4.
    expected: ["3", "5", "7", "8"],
    filter: any(
      condition("title", "eq", "Gamma"),
      all(
        condition("won", "eq", "false"),
        any(condition("amount", "lt", "1"), condition("due", "isEmpty")),
      ),
    ),
    name: "groups nested two deep",
  },
  {
    expected: ["1", "4", "6"],
    filter: all(condition("won", "eq", "true"), any()),
    name: "an empty group adds nothing",
  },
  {
    expected: ["1", "3"],
    filter: all({ kind: "records", negate: false, recordIds: ["1", "3"] }),
    name: "records by id",
  },
  {
    expected: ["2", "4", "5", "6", "7", "8"],
    filter: all({ kind: "records", negate: true, recordIds: ["1", "3"] }),
    name: "records other than these ids",
  },
  {
    // "alpha" exactly: 2; by id: 3, 5.
    expected: ["2", "3", "5"],
    filter: any(condition("title", "eq", "alpha"), {
      kind: "records",
      negate: false,
      recordIds: ["3", "5"],
    }),
    name: "an or-group of a column and records",
  },
  {
    // Checked: 1, 4, 6; other than 1 to 7: 8.
    expected: ["1", "4", "6", "8"],
    filter: any(condition("won", "eq", "true"), {
      kind: "records",
      negate: true,
      recordIds: ["1", "2", "3", "4", "5", "6", "7"],
    }),
    name: "an or-group of a column and records other than these ids",
  },
  {
    expected: ["2"],
    filter: any(condition("title", "eq", "alpha"), {
      kind: "records",
      negate: false,
      recordIds: [],
    }),
    name: "an or-group whose records match nothing keeps its column",
  },
  {
    expected: ["1", "5"],
    name: "search across columns, case-insensitively",
    search: { columns: ["title", "meta"], text: "GOLD" },
  },
  {
    expected: ["1", "2", "8"],
    name: "search compares numbers by their text",
    search: { columns: ["title", "amount"], text: "100" },
  },
  {
    expected: ["5"],
    name: "search takes % literally",
    search: { columns: ["title"], text: "50%" },
  },
  {
    expected: ["1", "2", "3", "4", "5", "6", "7", "8"],
    name: "no sorts: key order",
  },
  {
    // NULLs first when descending; equal decimals (100.5, 100.50) in key order.
    expected: ["4", "6", "8", "1", "2", "5", "3", "7"],
    name: "amount descending",
    sorts: [desc("amount")],
  },
  {
    expected: ["7", "3", "5", "1", "2", "8", "6", "4"],
    name: "amount ascending, NULLs last",
    sorts: [asc("amount")],
  },
  {
    expected: ["4", "6", "1", "2", "5", "8", "7", "3"],
    name: "bigint descending, past 2^53",
    sorts: [desc("big")],
  },
  {
    expected: ["2", "5", "8", "4", "6", "1", "7", "3"],
    name: "boolean then date descending",
    sorts: [asc("won"), desc("due")],
  },
  {
    expected: ["8", "6", "1", "2", "7", "3", "5", "4"],
    name: "timestamp ascending",
    sorts: [asc("closed_at")],
  },
  {
    expected: ["1", "5", "8", "3", "6", "2", "4", "7"],
    name: "uuid ascending",
    sorts: [asc("owner")],
  },
  {
    expected: ["3", "8", "1", "4", "6", "7", "5", "2"],
    name: "text array descending",
    sorts: [desc("tags")],
  },
];

/** Memberships by role (NULL last), then by key: team (as a number), then member. */
export const MEMBERSHIP_ORDER: readonly (readonly [string, string])[] = [
  ["1", OWNER_B],
  ["2", OWNER_A],
  ["10", OWNER_B],
  ["1", OWNER_A],
  ["2", "0000000c-0000-4000-8000-000000000003"],
];

/** Reads that name what the binding doesn't hold, or values the column can't take. */
export const REFUSED_FILTERS: readonly ColumnCondition[] = [
  condition("nope", "eq", "x"),
  condition("amount", "eq", "lots"),
  condition("won", "eq", "yes"),
  condition("due", "eq", "tomorrow"),
  condition("owner", "eq", "not-a-uuid"),
  condition("won", "iLike", "t"),
  condition("due", "isRelativeToToday", "someday"),
];
