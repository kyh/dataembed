/**
 * The reader conformance suite: what every kind's `SourceReader` answers for the dataset
 * (`dataset.ts`) and its cases (`cases.ts`). A kind runs it from a test file of its own
 * (`postgres/conformance.test.ts`) inside a `describe`, with a harness that creates the dataset
 * somewhere the reader reads and removes it after. The tables are introspected through the
 * reader and bound with the kind's type map, as the record service binds them.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { DataSourceError } from "../errors";
import type {
  IntrospectedTableDetail,
  ListQuery,
  ObjectBinding,
  SourceReader,
  SourceRow,
  SourceTypeMap,
} from "../source";
import { condition, FILTER_CASES, LIST_CASES, MEMBERSHIP_ORDER, REFUSED_FILTERS } from "./cases";
import type { DatasetTable } from "./dataset";
import { DATASET, NOW, OWNER_A, OWNER_B } from "./dataset";

/** A reader over the dataset, where its kind put it. */
export interface ReaderUnderTest {
  reader: SourceReader;
  /** The schema (or the kind's equivalent) `introspect` finds the dataset's tables in. */
  schema: string;
  typeMap: SourceTypeMap;
}

export interface ConformanceHarness {
  /** Removes the dataset and closes what `open` opened. */
  close: () => Promise<void>;
  /** Creates the dataset's tables and rows, and returns a reader over them. */
  open: (dataset: readonly DatasetTable[]) => Promise<ReaderUnderTest>;
}

const isCode = (code: DataSourceError["code"]) => (error: Error) =>
  error instanceof DataSourceError && error.code === code;

const byId = (rows: readonly SourceRow[]) =>
  rows.toSorted((a, b) => Number(a.id) - Number(b.id)).map((row) => row.values);

/** Registers the suite's tests in the current `describe`. */
export const readerConformance = (harness: ConformanceHarness) => {
  let target: ReaderUnderTest;
  let tables: IntrospectedTableDetail[] = [];

  before(async () => {
    target = await harness.open(DATASET);
    tables = await target.reader.introspect([target.schema]);
  });

  after(() => harness.close());

  const bindingOf = (name: string): ObjectBinding => {
    const table = tables.find((candidate) => candidate.name === name);
    assert.ok(table, `table ${name}`);
    return {
      columns: table.columns.map((column) =>
        target.typeMap.bindColumn({
          isArray: column.isArray,
          name: column.name,
          sourceType: column.sourceType,
        }),
      ),
      primaryKey: table.primaryKey,
      schema: target.schema,
      table: name,
    };
  };

  /** Every page of a read at `limit` rows a page: the ids and rows in order, and how many pages. */
  const readAll = async (
    query: Partial<ListQuery> & { object: ObjectBinding },
    limit = 100,
  ): Promise<{ ids: string[]; pages: number; rows: SourceRow[] }> => {
    const rows: SourceRow[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await target.reader.list({
        filter: null,
        now: NOW,
        search: null,
        select: [],
        sorts: [],
        timeZone: "UTC",
        ...query,
        cursor,
        limit,
      });
      rows.push(...page.rows);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 20);
    return { ids: rows.map((row) => row.id ?? "null"), pages, rows };
  };

  test("neutral types introspect to their kinds, keys included", () => {
    const deals = tables.find((table) => table.name === "deals");
    assert.deepEqual(
      deals?.columns.map((column) => [column.name, column.kind, column.isArray]),
      [
        ["id", "number", false],
        ["title", "text", false],
        ["amount", "number", false],
        ["big", "number", false],
        ["won", "boolean", false],
        ["due", "date", false],
        ["closed_at", "timestamp", false],
        ["owner", "uuid", false],
        ["meta", "json", false],
        ["tags", "text", true],
      ],
    );
    assert.deepEqual(Object.fromEntries(tables.map((table) => [table.name, table.primaryKey])), {
      deals: ["id"],
      dupes: null,
      events: null,
      memberships: ["team", "member"],
    });
  });

  for (const [filtered, expected, timeZone] of FILTER_CASES) {
    const zone = timeZone === undefined ? "" : ` in ${timeZone}`;
    test(`${filtered.column} ${filtered.operator} ${JSON.stringify(filtered.value)}${zone}`, async () => {
      const { ids } = await readAll({
        filter: { conditions: [filtered], join: "and" },
        object: bindingOf("deals"),
        timeZone: timeZone ?? "UTC",
      });
      assert.deepEqual(ids, expected);
    });
  }

  for (const { expected, filter, name, search, sorts } of LIST_CASES) {
    test(`${name}: one read, and keyset pages of 3 that concatenate to it`, async () => {
      const query = {
        filter: filter ?? null,
        object: bindingOf("deals"),
        search: search ?? null,
        sorts: sorts ?? [],
      };
      const whole = await readAll(query);
      assert.deepEqual(whole.ids, expected);
      const paged = await readAll(query, 3);
      assert.deepEqual(paged.ids, expected);
      assert.equal(new Set(paged.ids).size, paged.ids.length, "each row once");
      assert.equal(paged.pages, Math.max(1, Math.ceil(expected.length / 3)));
    });
  }

  test("relative dates count from the query's moment", async () => {
    const { ids } = await readAll({
      filter: { conditions: [condition("due", "isRelativeToToday", "-1 day")], join: "and" },
      // A week later, "yesterday" is 2024-03-21: no deal is due then; 2024-03-22 is "today".
      now: new Date("2024-03-22T12:00:00Z"),
      object: bindingOf("deals"),
    });
    assert.deepEqual(ids, []);
    const today = await readAll({
      filter: { conditions: [condition("due", "isRelativeToToday", "0 days")], join: "and" },
      now: new Date("2024-03-22T12:00:00Z"),
      object: bindingOf("deals"),
    });
    assert.deepEqual(today.ids, ["6"]);
  });

  test("composite keys page by key, a key column compared as its type", async () => {
    const { ids, pages } = await readAll(
      { object: bindingOf("memberships"), sorts: [{ column: "role", direction: "asc" }] },
      2,
    );
    assert.deepEqual(
      ids,
      MEMBERSHIP_ORDER.map((key) => JSON.stringify(key)),
    );
    assert.equal(pages, 3);
  });

  test("keyless pages are disjoint and cover every row, ties included", async () => {
    const { ids, pages, rows } = await readAll(
      {
        object: bindingOf("events"),
        select: ["n", "at"],
        sorts: [{ column: "at", direction: "asc" }],
      },
      3,
    );
    assert.equal(pages, 3);
    assert.ok(ids.every((id) => id === "null"));
    assert.deepEqual(
      rows.map((row) => Number(row.values.n)).toSorted((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7],
    );
    const at = rows.map((row) => row.values.at);
    assert.deepEqual(at, [
      "2024-01-01T00:00:00Z",
      "2024-01-01T00:00:00Z",
      "2024-01-01T00:00:00Z",
      "2024-01-02T00:00:00Z",
      "2024-01-02T00:00:00Z",
      "2024-01-03T00:00:00Z",
      null,
    ]);
  });

  test("keyless pages of any size read the whole read's one order, tied rows included", async () => {
    // Sorted by a column it doesn't select, so rows tie on the sort but read differently.
    const query = {
      object: bindingOf("events"),
      select: ["n", "level"],
      sorts: [{ column: "at", direction: "asc" as const }],
    };
    const whole = await readAll(query);
    assert.equal(whole.rows.length, 7);
    for (const limit of [1, 2, 3, 4, 6]) {
      const paged = await readAll(query, limit);
      assert.deepEqual(
        paged.rows.map((row) => row.values),
        whole.rows.map((row) => row.values),
        `pages of ${limit}`,
      );
    }
  });

  test("count is exact under its cap, and the cap past it", async () => {
    const object = bindingOf("deals");
    const budget = { cap: 100, timeoutMs: 5000 };
    const base = { filter: null, now: NOW, object, search: null, timeZone: "UTC" };
    const won = { conditions: [condition("won", "eq", "true")], join: "and" as const };
    assert.deepEqual(await target.reader.count(base, budget), { count: 8, exact: true });
    assert.deepEqual(await target.reader.count({ ...base, filter: won }, budget), {
      count: 3,
      exact: true,
    });
    assert.deepEqual(await target.reader.count({ ...base, filter: won }, { ...budget, cap: 2 }), {
      count: 2,
      exact: false,
    });
    assert.deepEqual(
      await target.reader.count({ ...base, search: { columns: ["title"], text: "alpha" } }, budget),
      { count: 2, exact: true },
    );
    const nested = LIST_CASES.find((listCase) => listCase.name === "a nested group");
    assert.deepEqual(
      await target.reader.count({ ...base, filter: nested?.filter ?? null }, budget),
      {
        count: 2,
        exact: true,
      },
    );
  });

  test("getMany reads the rows of these ids, values normalized", async () => {
    const rows = await target.reader.getMany(
      bindingOf("deals"),
      ["6", "2", "42"],
      ["title", "amount", "big", "won", "due", "closed_at", "owner", "meta", "tags"],
    );
    assert.deepEqual(byId(rows), [
      {
        amount: 100.5,
        big: "9007199254740992",
        closed_at: "2024-03-10T07:30:00Z",
        due: "2024-03-15",
        id: 2,
        meta: null,
        owner: null,
        tags: [],
        title: "alpha",
        won: false,
      },
      {
        amount: 2000,
        big: "9223372036854775807",
        closed_at: "2024-03-09T23:30:00Z",
        due: "2024-03-22",
        id: 6,
        meta: [],
        owner: OWNER_B,
        tags: ["vip"],
        title: "BETA_deal",
        won: true,
      },
    ]);
  });

  test("matchIds pairs each id with its row, compared as the source compares the key", async () => {
    const deals = bindingOf("deals");
    const matched = await target.reader.matchIds(deals, ["01", "5", "005", "99"], ["title"]);
    assert.deepEqual(
      matched
        .map(({ requested, row }) => [requested, row.id, row.values.title])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      [
        ["005", "5", "Beta 50% off"],
        ["01", "1", "Alpha"],
        ["5", "5", "Beta 50% off"],
      ],
    );
    const upper = JSON.stringify(["01", OWNER_A.toUpperCase()]);
    const memberships = await target.reader.matchIds(
      bindingOf("memberships"),
      [upper, JSON.stringify(["3", OWNER_A])],
      [],
    );
    assert.deepEqual(
      memberships.map(({ requested, row }) => [requested, row.id]),
      [[upper, JSON.stringify(["1", OWNER_A])]],
    );
    assert.deepEqual(await target.reader.matchIds(deals, [], []), []);
    await assert.rejects(target.reader.matchIds(deals, ["abc"], []), isCode("validation"));
  });

  test("checkKey counts the rows a key would leave out or repeat", async () => {
    const dupes = bindingOf("dupes");
    assert.deepEqual(await target.reader.checkKey(dupes, ["code"]), { duplicates: 2, nulls: 1 });
    assert.deepEqual(await target.reader.checkKey(dupes, ["code", "region"]), {
      duplicates: 1,
      nulls: 2,
    });
    assert.deepEqual(await target.reader.checkKey(dupes, ["n"]), { duplicates: 0, nulls: 0 });
  });

  test("names outside the binding, and values a column can't take, are refused", async () => {
    const deals = bindingOf("deals");
    const refused = (query: Partial<ListQuery>) =>
      assert.rejects(readAll({ object: deals, ...query }), isCode("validation"));
    await refused({ select: ['title" FROM pg_catalog.pg_class --'] });
    await refused({ sorts: [{ column: "nope", direction: "asc" }] });
    await refused({ search: { columns: ["nope"], text: "x" } });
    for (const filtered of REFUSED_FILTERS) {
      await refused({ filter: { conditions: [filtered], join: "and" } });
    }
    await assert.rejects(
      target.reader.getMany({ ...deals, table: "missing_table" }, ["1"], []),
      isCode("schema_mismatch"),
    );
  });
};
