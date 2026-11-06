/**
 * The conformance dataset: tables in neutral column types, which every kind's harness creates in
 * a scratch place of its own (`postgres/conformance.test.ts`: a `crm_cf_<hex>` schema) before the
 * reader suite (`reader-suite.ts`) introspects and reads them. Values are written as text, the way
 * a source prints them: decimals keep their scale, int8 values go past 2^53, timestamps are ISO
 * instants, json is JSON text.
 */

/** The column types every kind maps: what `crm_cf_` tables are made of. */
export const NEUTRAL_TYPES = [
  "text",
  "integer",
  "decimal",
  "bigint",
  "boolean",
  "date",
  "timestamp",
  "uuid",
  "json",
  "textArray",
] as const;
export type NeutralType = (typeof NEUTRAL_TYPES)[number];

/** One cell: its text as the source prints it (`true`, `100.50`), a `textArray`'s texts, or NULL. */
export type DatasetValue = string | string[] | null;

export interface DatasetTable {
  columns: readonly { name: string; type: NeutralType }[];
  /** The key's columns, or null for a table without one. */
  key: readonly string[] | null;
  name: string;
  /** Each row's cells, in column order. */
  rows: readonly (readonly DatasetValue[])[];
}

/** The moment every query of the suite runs at: today is 2024-03-15 (UTC). */
export const NOW = new Date("2024-03-15T12:00:00Z");

export const OWNER_A = "0000000a-0000-4000-8000-000000000001";
export const OWNER_B = "0000000b-0000-4000-8000-000000000002";
export const OWNER_C = "0000000c-0000-4000-8000-000000000003";

/**
 * Deals: a single key, NULLs and empty strings, case variants ("Alpha"/"alpha", "gamma"/"Gamma"),
 * int8 values past 2^53, decimals of mixed scale (`100.5` and `100.50`), and instants on both
 * sides of the DST changes of New York (2024-03-10 07:00Z) and Paris (2024-03-31 01:00Z).
 */
const deals: DatasetTable = {
  columns: [
    { name: "id", type: "integer" },
    { name: "title", type: "text" },
    { name: "amount", type: "decimal" },
    { name: "big", type: "bigint" },
    { name: "won", type: "boolean" },
    { name: "due", type: "date" },
    { name: "closed_at", type: "timestamp" },
    { name: "owner", type: "uuid" },
    { name: "meta", type: "json" },
    { name: "tags", type: "textArray" },
  ],
  key: ["id"],
  name: "deals",
  rows: [
    [
      "1",
      "Alpha",
      "100.5",
      "9007199254740993",
      "true",
      "2024-03-14",
      // 01:30 in New York, before the clocks move.
      "2024-03-10T06:30:00Z",
      OWNER_A,
      '{"tier": "gold"}',
      ["vip", "hot lead"],
    ],
    [
      "2",
      "alpha",
      "100.50",
      "9007199254740992",
      "false",
      "2024-03-15",
      // 03:30 in New York, after.
      "2024-03-10T07:30:00Z",
      null,
      null,
      [],
    ],
    [
      "3",
      "",
      "0",
      "-1",
      null,
      "2024-03-16",
      // 00:30 on 2024-03-31 in Paris (CET), still 2024-03-30 in UTC.
      "2024-03-30T23:30:00Z",
      OWNER_B,
      '{"tier": "silver"}',
      null,
    ],
    ["4", null, null, null, "true", null, null, null, "{}", ["vip"]],
    [
      "5",
      "Beta 50% off",
      "0.001",
      "42",
      "false",
      "2024-03-08",
      // 00:30 on 2024-04-01 in Paris (CEST): not 2024-03-31 there, though it is in UTC.
      "2024-03-31T22:30:00Z",
      OWNER_A,
      '"gold"',
      ["cold"],
    ],
    [
      "6",
      "BETA_deal",
      "2000",
      "9223372036854775807",
      "true",
      "2024-03-22",
      "2024-03-09T23:30:00Z",
      OWNER_B,
      "[]",
      ["vip"],
    ],
    [
      "7",
      "gamma",
      "-5.25",
      "0",
      null,
      "2024-04-15",
      // 00:30 on 2024-03-11 in New York (EDT): a fixed EST offset would put it on 2024-03-10.
      "2024-03-11T04:30:00Z",
      null,
      '{"n": 7}',
      ["hot lead"],
    ],
    [
      "8",
      "Gamma",
      "1000.000",
      "7",
      "false",
      "2024-02-15",
      // 23:59:59 on 2024-03-08 in New York.
      "2024-03-09T04:59:59Z",
      OWNER_A,
      null,
      null,
    ],
  ],
};

/** Memberships: a composite key (an integer and a uuid). */
const memberships: DatasetTable = {
  columns: [
    { name: "team", type: "integer" },
    { name: "member", type: "uuid" },
    { name: "role", type: "text" },
  ],
  key: ["team", "member"],
  name: "memberships",
  rows: [
    ["1", OWNER_A, "owner"],
    ["1", OWNER_B, "member"],
    ["2", OWNER_A, "member"],
    ["2", OWNER_C, null],
    ["10", OWNER_B, "member"],
  ],
};

/** Events: no key, and sort values that tie (`n` tells the rows apart). */
const events: DatasetTable = {
  columns: [
    { name: "n", type: "integer" },
    { name: "at", type: "timestamp" },
    { name: "level", type: "text" },
  ],
  key: null,
  name: "events",
  rows: [
    ["1", "2024-01-02T00:00:00Z", "info"],
    ["2", "2024-01-01T00:00:00Z", "info"],
    ["3", null, "warn"],
    ["4", "2024-01-01T00:00:00Z", "error"],
    ["5", "2024-01-03T00:00:00Z", "info"],
    ["6", "2024-01-01T00:00:00Z", "info"],
    ["7", "2024-01-02T00:00:00Z", "warn"],
  ],
};

/** Dupes: columns that would or wouldn't make a key (`checkKey`). */
const dupes: DatasetTable = {
  columns: [
    { name: "code", type: "text" },
    { name: "region", type: "text" },
    { name: "n", type: "integer" },
  ],
  key: null,
  name: "dupes",
  rows: [
    ["a", "x", "1"],
    ["a", "y", "2"],
    ["b", "x", "3"],
    ["b", "x", "4"],
    [null, "z", "5"],
    ["c", null, "6"],
    ["A", "x", "7"],
  ],
};

export const DATASET: readonly DatasetTable[] = [deals, memberships, events, dupes];
