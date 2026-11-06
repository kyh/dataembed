/**
 * Integration tests for a Postgres source (its reader and writer) against a real database, in a throwaway schema of
 * the customer database (`testing/connected-source.ts`: TEST_DATASOURCE_URL, e.g. a scratch
 * `crm_demo` database standing in for a customer's, else TEST_POSTGRES_URL); skipped without
 * TEST_POSTGRES_URL. Expected results come from hand-written SQL run directly, never from the
 * compiler under test.
 */
import "../../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, describe, test } from "node:test";

import type { SortDirection } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import postgres from "postgres";

import { customerDatabaseUrl, customerEndpoint } from "../../testing/connected-source";
import { dbSuiteSkip } from "../../testing/db-suite";
import { startPgProxy, targetOf } from "../../testing/pg-proxy";
import { until } from "../../testing/timing";
import type { DataSourceErrorCode } from "../errors";
import { DataSourceError } from "../errors";
import type { SourceHandle } from "../handle";
import type {
  CountQuery,
  IntrospectedTableDetail,
  ListQuery,
  ObjectBinding,
  SourceCondition,
  StoredColumn,
} from "../source";
import { causesOf } from "./driver-error";
import { createExternalSource } from "./open";
import type { ExternalConnection } from "./pool-cache";
import { closeExternalPools, evictExternalPool, getExternalPool } from "./pool-cache";
import { runTransaction } from "./transaction";
import { postgresTypeMap } from "./type-map";
import type { Committed, InsertedRow, RecordIntent } from "./writer";

const schema = `ds_it_${randomBytes(4).toString("hex")}`;
const S = `"${schema}"`;

/** The moment the queries of these tests run at (relative dates count from it). */
const NOW = new Date();

const connection = (overrides: Partial<ExternalConnection> = {}): ExternalConnection => {
  const { password, ...endpoint } = customerEndpoint();
  return {
    ...endpoint,
    accessMode: "read_write",
    ca: null,
    cacheKey: `test:${randomUUID()}`,
    maxConnections: 2,
    password: () => password,
    sslMode: "disable",
    statementTimeoutMs: 5000,
    ...overrides,
  };
};

const bindColumn = (column: StoredColumn) => postgresTypeMap.bindColumn(column);

/** Whether a failure is a deadlock (40P01), wherever it sits in the error's chain. */
const isDeadlock = (error: Error) =>
  causesOf(error).some((cause) => "code" in cause && cause.code === "40P01");

/** A source on the customer database; `close` evicts its pool, as deleting a source does. */
const sourceFor = (overrides: Partial<ExternalConnection> = {}, allowPrivateHosts = true) => {
  const settings = connection(overrides);
  return {
    ...createExternalSource(settings, { allowPrivateHosts }),
    close: () => evictExternalPool(settings.cacheKey),
  };
};

/** Records nothing: the writes of these tests book no intent. */
const noIntent = () => Promise.resolve(null);

/** What a write wrote, once it committed. */
const written = async <T>(write: Promise<Committed<T, null>>) => {
  const committed = await write;
  return committed.written;
};

/** One row updated through `updateMany`: the row after. */
const updateOne = async (
  target: SourceHandle,
  object: ObjectBinding,
  recordId: string,
  values: Record<string, JsonValue>,
) => {
  const {
    rows: [row],
  } = await written(target.writer.updateMany(object, [{ recordId, values }], noIntent));
  assert.ok(row, "the updated row");
  return row;
};

/** One row inserted through `insert` (which takes rows): the row written. */
const insertOne = async (
  target: SourceHandle,
  object: ObjectBinding,
  values: Record<string, JsonValue>,
  record: RecordIntent<InsertedRow[], unknown> = noIntent,
) => {
  const {
    written: [inserted],
  } = await target.writer.insert(object, [values], record);
  assert.ok(inserted, "the inserted row");
  return inserted;
};

const condition = (
  column: string,
  operator: Extract<SourceCondition, { kind: "column" }>["operator"],
  value: string | string[] = "",
): SourceCondition => ({ column, kind: "column", operator, value });

const hasCode = (code: DataSourceErrorCode) => (thrown: Error) =>
  thrown instanceof DataSourceError && thrown.code === code;

/** A two-column `(id int, name text)` binding of a table in the test schema. */
const idName = (table: string): ObjectBinding => ({
  columns: [
    bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
    bindColumn({ isArray: false, name: "name", sourceType: "text" }),
  ],
  primaryKey: ["id"],
  schema,
  table,
});

/** A gate a write's hook waits at until `open`, and whether the hook got there. */
const hookGate = () => {
  const reached = new AbortController();
  const opened = new AbortController();
  return {
    open: () => {
      opened.abort();
    },
    pass: async () => {
      reached.abort();
      if (!opened.signal.aborted) {
        await once(opened.signal, "abort");
      }
    },
    reached: async () => {
      if (!reached.signal.aborted) {
        await once(reached.signal, "abort");
      }
    },
  };
};

const FIXTURE = `
CREATE TYPE ${S}.stage AS ENUM ('lead', 'qualified', 'won', 'lost');
CREATE DOMAIN ${S}.positive_int AS int CHECK (VALUE > 0);
CREATE TABLE ${S}.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  domain text
);
CREATE TABLE ${S}.deals (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  stage ${S}.stage NOT NULL DEFAULT 'lead',
  stages ${S}.stage[],
  amount numeric,
  probability float8,
  score ${S}.positive_int,
  won boolean,
  due date,
  closed_at timestamptz,
  local_at timestamp,
  owner_email text,
  company_id uuid REFERENCES ${S}.companies (id) ON DELETE SET NULL,
  status text CHECK (status IN ('open', 'closed')),
  tags text[],
  meta jsonb,
  ip inet,
  code varchar(10) UNIQUE,
  total numeric GENERATED ALWAYS AS (amount * 2) STORED
);
COMMENT ON COLUMN ${S}.deals.title IS 'What the deal is called';
CREATE TABLE ${S}.deal_notes (
  deal_id bigint NOT NULL REFERENCES ${S}.deals (id) ON DELETE CASCADE,
  line int NOT NULL,
  body text,
  PRIMARY KEY (deal_id, line)
);
CREATE TABLE ${S}.regions (code text NOT NULL, region text NOT NULL, label text, UNIQUE (code, region));
CREATE TABLE ${S}.events (at timestamptz, payload json, level text);
CREATE TABLE ${S}.flags (id int PRIMARY KEY, done boolean);
INSERT INTO ${S}.flags VALUES (1, true), (2, false), (3, NULL);
CREATE VIEW ${S}.big_deals AS SELECT id, title, amount FROM ${S}.deals WHERE amount > 1000;
CREATE VIEW ${S}.slow AS SELECT 1 AS id, pg_sleep(1)::text AS slept;
INSERT INTO ${S}.companies (id, name, domain) VALUES
  ('00000000-0000-4000-8000-000000000001', 'Acme', 'acme.com'),
  ('00000000-0000-4000-8000-000000000002', 'Globex', NULL);
INSERT INTO ${S}.deals
  (title, stage, stages, amount, probability, score, won, due, closed_at, local_at, owner_email,
   company_id, status, tags, meta, ip, code)
SELECT
  CASE i WHEN 7 THEN '50% off_x' WHEN 8 THEN 'Deal_with_underscore' ELSE 'Deal ' || lpad(i::text, 2, '0') END,
  (ARRAY['lead', 'qualified', 'won', 'lost'])[1 + i % 4]::${S}.stage,
  CASE WHEN i % 5 = 0 THEN NULL WHEN i % 5 = 1 THEN '{}' ELSE ARRAY[(ARRAY['lead', 'won'])[1 + i % 2]]::${S}.stage[] END,
  CASE WHEN i % 6 = 0 THEN NULL ELSE (i % 7) * 500.25 END,
  CASE WHEN i % 4 = 0 THEN NULL ELSE (i % 10) / 10.0 END,
  CASE WHEN i % 3 = 0 THEN NULL ELSE 1 + i % 5 END,
  CASE WHEN i % 3 = 0 THEN NULL ELSE i % 2 = 0 END,
  CASE WHEN i % 8 = 0 THEN NULL ELSE (now() AT TIME ZONE 'UTC')::date + (i % 9 - 4) END,
  CASE WHEN i % 7 = 0 THEN NULL ELSE timestamptz '2024-03-09 00:00:00+00' + (i * interval '5 hours') END,
  CASE WHEN i % 7 = 0 THEN NULL ELSE timestamp '2024-03-09 00:00:00' + (i * interval '5 hours') END,
  CASE WHEN i % 4 = 0 THEN NULL WHEN i % 4 = 1 THEN '' ELSE 'owner' || (i % 3) || '@x.com' END,
  CASE WHEN i % 2 = 0 THEN '00000000-0000-4000-8000-000000000001'::uuid END,
  CASE WHEN i % 3 = 0 THEN NULL WHEN i % 3 = 1 THEN 'open' ELSE 'closed' END,
  CASE WHEN i % 5 = 0 THEN NULL WHEN i % 5 = 1 THEN '{}' WHEN i % 5 = 2 THEN '{vip}' ELSE '{vip,"hot lead"}' END::text[],
  CASE WHEN i % 6 = 0 THEN NULL WHEN i % 6 = 1 THEN '{}' WHEN i % 6 = 2 THEN '"gold"' ELSE jsonb_build_object('tier', 'gold', 'n', i) END,
  CASE WHEN i % 5 = 0 THEN inet '10.0.0.1' END,
  'C' || i
FROM generate_series(1, 30) AS i;
INSERT INTO ${S}.deal_notes (deal_id, line, body)
SELECT d, l, CASE WHEN (d + l) % 4 = 0 THEN NULL ELSE 'note ' || ((d * l) % 5) END
FROM generate_series(1, 6) AS d, generate_series(1, 4) AS l;
INSERT INTO ${S}.events (at, payload, level)
SELECT timestamptz '2024-01-01' + i * interval '1 day', json_build_object('i', i), 'info'
FROM generate_series(1, 9) AS i;
`;

describe("postgres source (integration)", { skip: dbSuiteSkip }, () => {
  const admin = postgres(customerDatabaseUrl(), { max: 2, onnotice: () => null });

  /** Resolves once a session waits on a lock in a statement whose text is like `like`. */
  const lockWait = (like: string) =>
    until(
      async () => {
        const [row] = await admin.unsafe(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
          [like],
        );
        return (row?.n ?? 0) > 0;
      },
      `a session waits on a lock in a statement like ${like}`,
      10_000,
    );
  const source = sourceFor();
  /** A count under the usual budget. */
  const counted = (query: CountQuery, cap: number) =>
    source.reader.count(query, { cap, timeoutMs: 5000 });
  let tables: IntrospectedTableDetail[] = [];

  const tableNamed = (name: string) => {
    const table = tables.find((candidate) => candidate.name === name);
    assert.ok(table, `table ${name}`);
    return table;
  };

  const bindingOf = (name: string): ObjectBinding => {
    const table = tableNamed(name);
    return {
      columns: table.columns.map((column) =>
        bindColumn({ isArray: column.isArray, name: column.name, sourceType: column.sourceType }),
      ),
      primaryKey: table.primaryKey,
      schema,
      table: name,
    };
  };

  const truthIds = async (predicate: string, orderBy = "id") => {
    const rows = await admin.unsafe(
      `SELECT id::text AS record_id FROM ${S}.deals WHERE ${predicate} ORDER BY ${orderBy}`,
    );
    return rows.map((row) => String(row.record_id));
  };

  const listAll = async (query: Partial<ListQuery> & { object: ObjectBinding }, limit = 7) => {
    const ids: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await source.reader.list({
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
      ids.push(...page.rows.map((row) => row.id ?? "null"));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 100);
    return { ids, pages };
  };

  const dealsBinding = () => bindingOf("deals");

  /** How many rows the fixture's deals table holds. */
  const dealCount = async () => {
    const [row] = await admin.unsafe(`SELECT count(*)::int AS n FROM ${S}.deals`);
    return Number(row?.n);
  };

  /** Adds a citext column when the extension exists or can be installed (into this schema). */
  const addCitextColumn = async () => {
    try {
      await admin.unsafe(`CREATE EXTENSION IF NOT EXISTS citext SCHEMA ${S}`);
    } catch {
      return false;
    }
    const [citext] = await admin.unsafe(
      `SELECT quote_ident(n.nspname) AS schema FROM pg_type t
       JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'citext' LIMIT 1`,
    );
    if (!citext) {
      return false;
    }
    await admin.unsafe(
      `ALTER TABLE ${S}.companies ADD COLUMN handle ${String(citext.schema)}.citext UNIQUE;
       UPDATE ${S}.companies SET handle = upper(name);
       CREATE TABLE ${S}.handles (id int PRIMARY KEY, email ${String(citext.schema)}.citext);
       INSERT INTO ${S}.handles VALUES (1, 'A'), (2, 'a'), (3, 'b'), (4, 'B'), (5, 'c');`,
    );
    return true;
  };
  let hasCitext = false;

  before(async () => {
    await admin.unsafe(`CREATE SCHEMA ${S}`);
    await admin.unsafe(FIXTURE);
    hasCitext = await addCitextColumn();
    tables = await source.reader.introspect([schema]);
  });

  after(async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await admin.end();
    await closeExternalPools();
  });

  describe("test()", () => {
    test("reports server facts", async () => {
      const result = await source.reader.test();
      assert.ok(result.ok);
      assert.match(result.server, /^PostgreSQL \d+(?:\.\d+)?$/u);
      assert.equal(result.readOnly, false);
    });

    test("normalizes failures", async () => {
      const cases: [Partial<ExternalConnection>, string][] = [
        [{ password: () => "definitely-wrong" }, "auth"],
        [{ database: `missing_${randomBytes(4).toString("hex")}` }, "database_not_found"],
        [{ port: 1 }, "unreachable"],
        [{ sslMode: "verify-full" }, "tls"],
      ];
      for (const [overrides, kind] of cases) {
        const result = await sourceFor(overrides).reader.test();
        assert.equal(result.ok, false, kind);
        assert.equal(!result.ok && result.kind, kind, JSON.stringify(result));
        assert.doesNotMatch(result.ok ? "" : result.message, /definitely-wrong|missing_/u);
      }
      const blocked = await sourceFor({ host: "127.0.0.1" }, false).reader.test();
      assert.deepEqual(blocked.ok ? null : blocked.kind, "blocked_host");
    });

    test("a failed test evicts the source's pool, so the next call connects afresh", async () => {
      const proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
      const proxied = connection({ host: "127.0.0.1", port: proxy.port });
      const options = { allowPrivateHosts: true };
      const target = createExternalSource(proxied, options);
      try {
        const passed = await target.reader.test();
        assert.equal(passed.ok, true);
        const cached = await getExternalPool(proxied, options);
        // The pool's connection breaks under the test's statement.
        proxy.addRule({ action: { kind: "kill" }, match: /server_version_num/u, once: true });
        const failed = await target.reader.test();
        assert.equal(failed.ok, false);
        assert.notEqual(await getExternalPool(proxied, options), cached, "a new pool");
        const again = await target.reader.test();
        assert.equal(again.ok, true);
      } finally {
        await evictExternalPool(proxied.cacheKey);
        await proxy.close();
      }
    });
  });

  describe("introspect()", () => {
    test("maps citext to a text column", async (context) => {
      if (!hasCitext) {
        context.skip("citext is not available");
        return;
      }
      const handle = tableNamed("companies").columns.find((column) => column.name === "handle");
      assert.equal(handle?.sourceType, "citext");
      assert.equal(handle?.kind, "text");
      assert.equal(handle?.isUpdatable, true);
      const page = await source.reader.list({
        cursor: null,
        filter: {
          conditions: [{ column: "handle", kind: "column", operator: "iLike", value: "acm" }],
          join: "and",
        },
        limit: 10,
        now: NOW,
        object: bindingOf("companies"),
        search: null,
        select: ["handle"],
        sorts: [{ column: "handle", direction: "asc" }],
        timeZone: "UTC",
      });
      assert.deepEqual(
        page.rows.map((row) => row.values.handle),
        ["ACME"],
      );
      const renamed = await updateOne(
        source,
        bindingOf("companies"),
        "00000000-0000-4000-8000-000000000002",
        { handle: "globex-corp" },
      );
      assert.equal(renamed.values.handle, "globex-corp");
    });

    test("pages a citext sort without skipping rows", async (context) => {
      if (!hasCitext) {
        context.skip("citext is not available");
        return;
      }
      for (const direction of ["asc", "desc"] as const) {
        const query = {
          object: bindingOf("handles"),
          sorts: [{ column: "email", direction }],
        };
        const single = await listAll(query, 200);
        const paged = await listAll(query, 2);
        assert.equal(paged.pages, 3);
        assert.deepEqual(paged.ids, single.ids);
        assert.deepEqual(paged.ids.toSorted(), ["1", "2", "3", "4", "5"]);
      }
    });

    test("lists relations with kinds, keys and privileges", () => {
      const summary = Object.fromEntries(
        tables
          .filter((table) => table.name !== "handles")
          .map((table) => [table.name, { kind: table.kind, primaryKey: table.primaryKey }]),
      );
      assert.deepEqual(summary, {
        big_deals: { kind: "view", primaryKey: null },
        companies: { kind: "table", primaryKey: ["id"] },
        deal_notes: { kind: "table", primaryKey: ["deal_id", "line"] },
        deals: { kind: "table", primaryKey: ["id"] },
        events: { kind: "table", primaryKey: null },
        flags: { kind: "table", primaryKey: ["id"] },
        regions: { kind: "table", primaryKey: ["code", "region"] },
        slow: { kind: "view", primaryKey: null },
      });
      assert.deepEqual(tableNamed("big_deals").privileges, {
        delete: true,
        insert: true,
        select: true,
        update: true,
      });
      assert.equal(tableNamed("slow").privileges.insert, false);
    });

    test("maps columns to kinds, casts and attribute types", () => {
      const columns = Object.fromEntries(
        tableNamed("deals").columns.map((column) => [column.name, column]),
      );
      const pick = (name: string) => {
        const column = columns[name];
        assert.ok(column, name);
        return [
          column.sourceType,
          column.kind,
          column.attributeType,
          column.isArray,
          column.isUpdatable,
        ];
      };
      assert.deepEqual(pick("id"), ["int8", "number", "number", false, true]);
      assert.deepEqual(pick("title"), ["text", "text", "text", false, true]);
      assert.deepEqual(pick("stage"), [`"${schema}"."stage"`, "enum", "select", false, true]);
      assert.deepEqual(pick("stages"), [`"${schema}"."stage"`, "enum", "multi_select", true, true]);
      assert.deepEqual(pick("amount"), ["numeric", "number", "currency", false, true]);
      assert.deepEqual(pick("score"), ["int4", "number", "number", false, true]);
      assert.deepEqual(pick("won"), ["bool", "boolean", "checkbox", false, true]);
      assert.deepEqual(pick("due"), ["date", "date", "date", false, true]);
      assert.deepEqual(pick("closed_at"), ["timestamptz", "timestamp", "timestamp", false, true]);
      assert.deepEqual(pick("owner_email"), ["text", "text", "email", false, true]);
      assert.deepEqual(pick("company_id"), ["uuid", "uuid", "record_reference", false, true]);
      assert.deepEqual(pick("status"), ["text", "text", "select", false, true]);
      assert.deepEqual(pick("tags"), ["text", "text", "multi_select", true, true]);
      assert.deepEqual(pick("meta"), ["jsonb", "json", "json", false, true]);
      assert.deepEqual(pick("ip"), ["inet", "other", "text", false, true]);
      assert.deepEqual(pick("code"), ["varchar", "text", "text", false, true]);
      assert.deepEqual(pick("total"), ["numeric", "number", "number", false, false]);
      assert.deepEqual(columns.stage?.enumValues, ["lead", "qualified", "won", "lost"]);
      assert.deepEqual(columns.status?.enumValues, ["open", "closed"]);
      assert.deepEqual(columns.company_id?.references, {
        column: "id",
        schema,
        table: "companies",
      });
      assert.equal(columns.total?.isGenerated, true);
      assert.equal(columns.title?.comment, "What the deal is called");
      assert.equal(columns.title?.isNullable, false);
      assert.equal(columns.id?.isPrimaryKey, true);
      assert.equal(columns.stage?.defaultExpression, `'lead'::${schema}.stage`);
    });
  });

  describe("list() filters", () => {
    const cases: [SourceCondition, string][] = [
      [condition("stage", "inArray", ["won", "lost"]), "stage IN ('won', 'lost')"],
      [condition("stage", "notInArray", ["lead"]), "stage <> 'lead'"],
      [condition("stage", "eq", "won"), "stage = 'won'"],
      [condition("stage", "eq", "not-a-label"), "false"],
      [condition("score", "eq", "3"), "score = 3"],
      [condition("score", "lt", "2.5"), "score < 2.5"],
      [condition("probability", "gte", "0.5"), "probability >= 0.5"],
      [condition("local_at", "gte", "2024-03-10"), "local_at >= '2024-03-10'"],
      [
        condition("local_at", "isBetween", ["2024-03-10", "2024-03-10"]),
        "local_at::date = '2024-03-10'",
      ],
      [condition("stages", "inArray", ["won"]), `stages && ARRAY['won']::${S}.stage[]`],
      [condition("ip", "eq", "10.0.0.1/32"), "ip IS NOT NULL"],
    ];

    for (const [filterCondition, predicate] of cases) {
      const label =
        filterCondition.kind === "column"
          ? `${filterCondition.column} ${filterCondition.operator} ${JSON.stringify(filterCondition.value)}`
          : "records";
      test(label, async () => {
        const { ids } = await listAll(
          {
            filter: { conditions: [filterCondition], join: "and" },
            object: dealsBinding(),
          },
          200,
        );
        assert.deepEqual(ids, await truthIds(predicate));
      });
    }

    test("relative dates count from the query's moment, not the database's clock", async () => {
      const twoDaysOn = new Date(NOW.getTime() + 2 * 86_400_000);
      const { ids } = await listAll({
        filter: { conditions: [condition("due", "isRelativeToToday", "-3 days")], join: "and" },
        now: twoDaysOn,
        object: dealsBinding(),
      });
      assert.deepEqual(ids, await truthIds("due = (now() AT TIME ZONE 'UTC')::date - 1"));
      assert.ok(ids.length > 0);
    });
  });

  describe("list() keyset paging", () => {
    const orders: { sorts: [string, SortDirection][]; sql: string }[] = [
      { sorts: [["stage", "desc"]], sql: "stage DESC, id" },
      {
        sorts: [
          ["closed_at", "asc"],
          ["probability", "desc"],
          ["owner_email", "asc"],
        ],
        sql: "closed_at ASC NULLS LAST, probability DESC NULLS FIRST, owner_email ASC NULLS LAST, id",
      },
      { sorts: [["meta", "asc"]], sql: "meta::text ASC NULLS LAST, id" },
    ];

    for (const order of orders) {
      test(`pages through ${order.sql}`, async () => {
        const { ids, pages } = await listAll({
          object: bindingOf("deals"),
          sorts: order.sorts.map(([column, direction]) => ({ column, direction })),
        });
        assert.ok(pages > 2, `pages: ${pages}`);
        assert.deepEqual(ids, await truthIds("true", order.sql));
      });
    }

    test("normalizes values", async () => {
      const page = await source.reader.list({
        cursor: null,
        filter: { conditions: [{ kind: "records", negate: false, recordIds: ["4"] }], join: "and" },
        limit: 1,
        now: NOW,
        object: bindingOf("deals"),
        search: null,
        select: [
          "title",
          "amount",
          "probability",
          "won",
          "due",
          "closed_at",
          "local_at",
          "tags",
          "meta",
          "stages",
          "total",
          "ip",
        ],
        sorts: [],
        timeZone: "UTC",
      });
      const [row] = page.rows;
      assert.ok(row);
      assert.equal(row.id, "4");
      const [truth] = await admin.unsafe(
        `SELECT to_char(due, 'YYYY-MM-DD') AS due FROM ${S}.deals WHERE id = 4`,
      );
      assert.deepEqual(row.values, {
        amount: 2001,
        closed_at: "2024-03-09T20:00:00Z",
        due: truth?.due,
        id: 4,
        ip: null,
        local_at: "2024-03-09T20:00:00Z",
        meta: { n: 4, tier: "gold" },
        probability: null,
        stages: ["lead"],
        tags: ["vip", "hot lead"],
        title: "Deal 04",
        total: 4002,
        won: true,
      });
    });
  });

  describe("count()", () => {
    test("uses the planner estimate for large unfiltered tables", async () => {
      await admin.unsafe(`ANALYZE ${S}.deals`);
      assert.deepEqual(
        await counted(
          { filter: null, now: NOW, object: bindingOf("deals"), search: null, timeZone: "UTC" },
          10,
        ),
        { count: 30, exact: false },
      );
    });

    test("honours its own budget, shorter than the source's statement timeout", async () => {
      const started = Date.now();
      await assert.rejects(
        source.reader.count(
          {
            filter: {
              conditions: [{ column: "slept", kind: "column", operator: "isNotEmpty", value: "" }],
              join: "and",
            },
            now: NOW,
            object: bindingOf("slow"),
            search: null,
            timeZone: "UTC",
          },
          { cap: 10, timeoutMs: 200 },
        ),
        hasCode("timeout"),
      );
      assert.ok(Date.now() - started < 900, "cancelled at the count's budget, not the source's");
    });
  });

  describe("writes", () => {
    test("insert returns the normalized row, with defaults and generated columns", async () => {
      const { fresh, row } = await insertOne(source, bindingOf("deals"), {
        amount: "12345678901234567.25",
        closed_at: "2024-05-01T09:30:00+02:00",
        due: "2024-05-01",
        ip: "192.168.0.1",
        meta: { a: [1, null] },
        stages: ["won", "lost"],
        tags: ['quote"d', "back\\slash"],
        title: "Inserted",
      });
      assert.ok(row.id);
      assert.equal(fresh, true, "a base table's INSERT makes a new row");
      assert.equal(row.values.title, "Inserted");
      assert.equal(row.values.stage, "lead");
      assert.equal(row.values.amount, "12345678901234567.25");
      assert.equal(row.values.total, "24691357802469134.50");
      assert.equal(row.values.closed_at, "2024-05-01T07:30:00Z");
      assert.deepEqual(row.values.stages, ["won", "lost"]);
      assert.deepEqual(row.values.tags, ['quote"d', "back\\slash"]);
      assert.deepEqual(row.values.meta, { a: [1, null] });
      assert.equal(row.values.ip, "192.168.0.1/32");
      const [stored] = await admin.unsafe(
        `SELECT tags, amount::text AS amount FROM ${S}.deals WHERE id = $1`,
        [row.id],
      );
      assert.deepEqual(stored?.tags, ['quote"d', "back\\slash"]);
      assert.equal(stored?.amount, "12345678901234567.25");
    });

    test("insert writes several rows in one transaction, in order, or none of them", async () => {
      const deals = bindingOf("deals");
      const initial = await dealCount();
      const rows = await written(
        source.writer.insert(deals, [{ title: "Batch one" }, { title: "Batch two" }], noIntent),
      );
      assert.deepEqual(
        rows.map(({ fresh, row }) => [fresh, row.values.title]),
        [
          [true, "Batch one"],
          [true, "Batch two"],
        ],
      );
      assert.equal(await dealCount(), initial + 2);
      // The second row breaks a constraint: the first is rolled back with it.
      await assert.rejects(
        written(source.writer.insert(deals, [{ title: "Rolled back" }, { title: null }], noIntent)),
        hasCode("constraint"),
      );
      await assert.rejects(
        written(
          source.writer.insert(
            deals,
            [
              { id: 900_001, title: "Twin" },
              { id: 900_001, title: "Twin" },
            ],
            noIntent,
          ),
        ),
        (error: Error) =>
          hasCode("conflict")(error) && error.message === "Two of the records name id 900001.",
      );
      assert.equal(await dealCount(), initial + 2);
    });

    test("an update changes exactly one row and returns it", async () => {
      const deals = bindingOf("deals");
      const row = await updateOne(source, deals, "5", { amount: 10, title: "Renamed", won: null });
      assert.equal(row.id, "5");
      assert.equal(row.values.title, "Renamed");
      assert.equal(row.values.amount, 10);
      assert.equal(row.values.total, 20);
      assert.equal(row.values.won, null);
      await assert.rejects(
        updateOne(source, deals, "100000", { title: "x" }),
        hasCode("not_found"),
      );
      const unchanged = await updateOne(source, deals, "5", {});
      assert.equal(unchanged.values.title, "Renamed");
    });

    test("composite keys address rows", async () => {
      const notes = bindingOf("deal_notes");
      const updated = await updateOne(source, notes, '["2","3"]', { body: "edited" });
      assert.equal(updated.id, '["2","3"]');
      const rows = await source.reader.getMany(
        notes,
        ['["2","3"]', '["1","1"]', '["99","1"]'],
        ["body"],
      );
      assert.deepEqual(rows.map((row) => row.id).toSorted(), ['["1","1"]', '["2","3"]']);
      assert.deepEqual(
        await written(source.writer.delete(notes, ['["2","3"]', '["99","1"]'], noIntent)),
        {
          count: 1,
          recordIds: ['["2","3"]'],
        },
      );
    });

    test("constraint violations are typed and name the culprit", async () => {
      const deals = bindingOf("deals");
      const duplicate = await insertOne(source, deals, { code: "C1", title: "dup" }).then(
        () => null,
        (error: Error) => error,
      );
      assert.ok(duplicate instanceof DataSourceError && duplicate.code === "constraint");
      assert.equal(duplicate.constraint, "deals_code_key");
      const missing = await insertOne(source, deals, { title: null }).then(
        () => null,
        (error: Error) => error,
      );
      assert.ok(missing instanceof DataSourceError && missing.code === "constraint");
      assert.equal(missing.column, "title");
      await assert.rejects(
        insertOne(source, deals, { company_id: randomUUID(), title: "orphan" }),
        hasCode("constraint"),
      );
      await assert.rejects(
        insertOne(source, deals, { status: "maybe", title: "bad status" }),
        hasCode("constraint"),
      );
      await assert.rejects(
        insertOne(source, deals, { stage: "nope", title: "x" }),
        hasCode("validation"),
      );
      await assert.rejects(
        insertOne(source, deals, { code: "x".repeat(11), title: "x" }),
        hasCode("validation"),
      );
      // An explicit id that names an existing row is refused before the INSERT: no upsert, no
      // duplicate where the key isn't enforced.
      await assert.rejects(insertOne(source, deals, { id: 1, title: "x" }), hasCode("conflict"));
    });

    test("delete removes by id", async () => {
      const deals = bindingOf("deals");
      const { row: created } = await insertOne(source, deals, { title: "to delete" });
      assert.ok(created.id);
      assert.deepEqual(
        await written(source.writer.delete(deals, [`0${created.id}`, "999999"], noIntent)),
        {
          count: 1,
          recordIds: [created.id],
        },
      );
      assert.deepEqual(await source.reader.getMany(deals, [created.id], ["title"]), []);
      assert.deepEqual(await written(source.writer.delete(deals, [], noIntent)), {
        count: 0,
        recordIds: [],
      });
    });

    test("delete works through a view whose rule archives rows instead", async () => {
      // Postgres refuses DELETE … RETURNING here: the rule has no RETURNING of its own.
      await admin.unsafe(
        `CREATE TABLE ${S}.base (id int PRIMARY KEY, name text NOT NULL, archived boolean NOT NULL DEFAULT false);
         INSERT INTO ${S}.base VALUES (1, 'A', false), (2, 'B', false), (3, 'C', false);
         CREATE VIEW ${S}.active AS SELECT id, name FROM ${S}.base WHERE NOT archived;
         CREATE RULE active_delete AS ON DELETE TO ${S}.active
           DO INSTEAD UPDATE ${S}.base SET archived = true WHERE id = OLD.id;`,
      );
      const active: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
          bindColumn({ isArray: false, name: "name", sourceType: "text" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "active",
      };
      assert.deepEqual(await written(source.writer.delete(active, ["2", "99"], noIntent)), {
        count: 1,
        recordIds: ["2"],
      });
      const rows = await admin.unsafe(`SELECT id, archived FROM ${S}.base ORDER BY id`);
      assert.deepEqual(
        rows.map((row) => [row.id, row.archived]),
        [
          [1, false],
          [2, true],
          [3, false],
        ],
      );
      assert.deepEqual(await source.reader.getMany(active, ["2"], []), []);
    });
  });

  describe("writes report what they changed", () => {
    test("updateMany returns the rows after and before, read under a row lock", async () => {
      const deals = bindingOf("deals");
      const [stored] = await admin.unsafe(
        `SELECT title, amount::text AS amount FROM ${S}.deals WHERE id = 4`,
      );
      const amount = stored?.amount === null ? null : Number(stored?.amount);
      const { before: rowsBefore, rows } = await written(
        source.writer.updateMany(
          deals,
          [
            { recordId: "4", values: { title: "Four" } },
            { recordId: "4", values: { amount: 44 } },
            { recordId: "3", values: {} },
          ],
          noIntent,
        ),
      );
      assert.deepEqual(
        rows.map((row) => [row.id, row.values.title, row.values.amount]),
        [
          ["4", "Four", amount],
          ["4", "Four", 44],
          ["3", rows[2]?.values.title, rows[2]?.values.amount],
        ],
      );
      assert.deepEqual(
        [...rowsBefore].map(([id, row]) => [id, row.values.title, row.values.amount]),
        [
          ["3", rows[2]?.values.title, rows[2]?.values.amount],
          ["4", stored?.title, amount],
        ],
        "before holds every updated row, in key order",
      );
      await assert.rejects(
        written(
          source.writer.updateMany(
            deals,
            [
              { recordId: "4", values: { title: "Rolled back" } },
              { recordId: "100000", values: {} },
            ],
            noIntent,
          ),
        ),
        hasCode("not_found"),
        "an update with no values still needs its row",
      );
      assert.deepEqual(await truthIds(`title = 'Rolled back'`), []);
    });

    test("overlapping updates in opposite orders lock rows in key order and don't deadlock", async () => {
      // Stored in the opposite order to the key: a scan meets the rows from the highest id down.
      await admin.unsafe(
        `CREATE TABLE ${S}.reversed (id int PRIMARY KEY, n int);
         INSERT INTO ${S}.reversed SELECT i, 0 FROM generate_series(12, 1, -1) AS i;`,
      );
      const reversed: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
          bindColumn({ isArray: false, name: "n", sourceType: "int4" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "reversed",
      };
      const keys = Array.from({ length: 12 }, (_, index) => String(index + 1));
      const { before: lockedRows } = await written(
        source.writer.updateMany(
          reversed,
          keys.toReversed().map((recordId) => ({ recordId, values: { n: 1 } })),
          noIntent,
        ),
      );
      assert.deepEqual([...lockedRows.keys()], keys, "rows are read (and locked) in key order");
      const deals = bindingOf("deals");
      const ids = Array.from({ length: 20 }, (_, index) => String(index + 1));
      const forward = ids.map((recordId) => ({ recordId, values: { probability: 0.1 } }));
      const backward = ids
        .toReversed()
        .map((recordId) => ({ recordId, values: { probability: 0.2 } }));
      const outcomes = await Promise.allSettled(
        Array.from({ length: 6 }, (_, index) =>
          written(source.writer.updateMany(deals, index % 2 === 0 ? forward : backward, noIntent)),
        ),
      );
      assert.deepEqual(
        outcomes.map((outcome) => outcome.status),
        outcomes.map(() => "fulfilled"),
      );
    });

    test("a relation that can't lock rows is read without the lock", async () => {
      // DISTINCT makes FOR NO KEY UPDATE illegal on the view; its trigger still accepts updates.
      await admin.unsafe(
        `CREATE TABLE ${S}.tags_base (id int PRIMARY KEY, name text NOT NULL);
         INSERT INTO ${S}.tags_base VALUES (1, 'red'), (2, 'blue');
         CREATE VIEW ${S}.tags_distinct AS SELECT DISTINCT id, name FROM ${S}.tags_base;
         CREATE FUNCTION ${S}.tags_update() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN UPDATE ${S}.tags_base SET name = NEW.name WHERE id = OLD.id; RETURN NEW; END $$;
         CREATE TRIGGER tags_update INSTEAD OF UPDATE ON ${S}.tags_distinct
           FOR EACH ROW EXECUTE FUNCTION ${S}.tags_update();`,
      );
      const view: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
          bindColumn({ isArray: false, name: "name", sourceType: "text" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "tags_distinct",
      };
      const { before: viewBefore, rows } = await written(
        source.writer.updateMany(
          view,
          [
            { recordId: "2", values: { name: "green" } },
            { recordId: "1", values: { name: "pink" } },
          ],
          noIntent,
        ),
      );
      assert.equal(viewBefore.get("2")?.values.name, "blue");
      assert.equal(viewBefore.get("1")?.values.name, "red");
      assert.deepEqual(
        rows.map((row) => [row.id, row.values.name]),
        [
          ["2", "green"],
          ["1", "pink"],
        ],
        "returned in the order given",
      );
      const [row] = await admin.unsafe(`SELECT name FROM ${S}.tags_base WHERE id = 2`);
      assert.equal(row?.name, "green");
    });

    test("a delete and an update of the same rows, stored in reverse key order, never fail with a deadlock", async () => {
      await admin.unsafe(`CREATE TABLE ${S}.heap (id int PRIMARY KEY, name text NOT NULL)`);
      const heap: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
          bindColumn({ isArray: false, name: "name", sourceType: "text" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "heap",
      };
      const ids = Array.from({ length: 400 }, (_, index) => String(index + 1));
      for (let round = 0; round < 8; round += 1) {
        // Inserted in descending key order: a DELETE scanning the table meets the rows that way,
        // while an update locks them in key order. The delete locks them in key order first, so
        // one of the two waits for the other.
        await admin.unsafe(
          `INSERT INTO ${S}.heap SELECT i, 'Row ' || i FROM generate_series(400, 1, -1) AS i`,
        );
        const outcomes = await Promise.allSettled([
          written(
            source.writer.updateMany(
              heap,
              ids.map((recordId) => ({ recordId, values: { name: `Round ${round}` } })),
              noIntent,
            ),
          ),
          written(source.writer.delete(heap, ids, noIntent)),
        ]);
        for (const outcome of outcomes) {
          if (outcome.status === "rejected") {
            const reason =
              outcome.reason instanceof Error ? outcome.reason : new Error(String(outcome.reason));
            assert.ok(!isDeadlock(reason), `round ${round}: ${reason.message}`);
          }
        }
        // The delete always lands (an update that came second finds no rows: NOT_FOUND).
        assert.equal(outcomes[1]?.status, "fulfilled", `round ${round}`);
        await admin.unsafe(`DELETE FROM ${S}.heap`);
      }
    });

    test("delete refuses a key that matches more rows than ids, and changes nothing", async () => {
      await admin.unsafe(
        `CREATE TABLE ${S}.dupes (code text NOT NULL, region text NOT NULL);
         INSERT INTO ${S}.dupes VALUES ('dup', 'eu'), ('dup', 'us'), ('one', 'eu');`,
      );
      const dupes: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "code", sourceType: "text" }),
          bindColumn({ isArray: false, name: "region", sourceType: "text" }),
        ],
        primaryKey: ["code"],
        schema,
        table: "dupes",
      };
      await assert.rejects(
        written(source.writer.delete(dupes, ["dup"], noIntent)),
        hasCode("validation"),
      );
      await assert.rejects(
        written(source.writer.delete(dupes, ["dup", "one"], noIntent)),
        hasCode("validation"),
      );
      const [left] = await admin.unsafe(`SELECT count(*)::int AS n FROM ${S}.dupes`);
      assert.equal(left?.n, 3);
    });

    test("the intent is recorded under the write's row locks, before COMMIT; a failure rolls the write back", async () => {
      await admin.unsafe(
        `CREATE TABLE ${S}.hooked (id int PRIMARY KEY, name text NOT NULL);
         INSERT INTO ${S}.hooked VALUES (1, 'one'), (2, 'two');`,
      );
      const hooked: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "int4" }),
          bindColumn({ isArray: false, name: "name", sourceType: "text" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "hooked",
      };
      /** What another session sees of row `id`: its committed name, and whether it is locked. */
      const seen = async (id: number) => {
        const [row] = await admin.unsafe(`SELECT name FROM ${S}.hooked WHERE id = $1`, [id]);
        const locked = await admin
          .begin(async (tx) => {
            await tx.unsafe("SET LOCAL lock_timeout = '50ms'");
            await tx.unsafe(`SELECT 1 FROM ${S}.hooked WHERE id = $1 FOR NO KEY UPDATE`, [id]);
            return false;
          })
          .catch(() => true);
        return { locked, name: row ? String(row.name) : null };
      };
      const views: Awaited<ReturnType<typeof seen>>[] = [];
      /** Looks at row `id` from another session, and records what the write wrote as its intent. */
      const looking =
        (id: number) =>
        async <T>(write: T) => {
          views.push(await seen(id));
          return write;
        };
      const updated = await source.writer.updateMany(
        hooked,
        [{ recordId: "1", values: { name: "uno" } }],
        looking(1),
      );
      // What the hook returned is the write's `recorded`, next to what it wrote.
      assert.equal(updated.recorded, updated.written);
      assert.deepEqual(
        updated.written.rows.map((row) => row.values.name),
        ["uno"],
      );
      await insertOne(source, hooked, { id: 3, name: "three" }, looking(3));
      const deleted = await source.writer.delete(hooked, ["2"], looking(2));
      assert.deepEqual(deleted.recorded, { count: 1, recordIds: ["2"] });
      assert.deepEqual(views, [
        { locked: true, name: "one" },
        { locked: false, name: null },
        { locked: true, name: "two" },
      ]);
      // A failure rolls the write back and comes back as it was thrown.
      const refusal = new Error("no seq for you");
      const refuse = () => Promise.reject(refusal);
      const isRefusal = (error: Error) => error === refusal;
      await assert.rejects(
        source.writer.updateMany(hooked, [{ recordId: "1", values: { name: "never" } }], refuse),
        isRefusal,
      );
      await assert.rejects(insertOne(source, hooked, { id: 4, name: "never" }, refuse), isRefusal);
      await assert.rejects(source.writer.delete(hooked, ["3"], refuse), isRefusal);
      const rows = await admin.unsafe(`SELECT id, name FROM ${S}.hooked ORDER BY id`);
      assert.deepEqual(
        rows.map((row) => [row.id, row.name]),
        [
          [1, "uno"],
          [3, "three"],
        ],
      );
    });

    test("an insert whose row comes back without a usable id rolls back", async () => {
      // The view's trigger inserts the row but returns a NULL key; another id is too long.
      await admin.unsafe(
        `CREATE TABLE ${S}.keyed_base (id text PRIMARY KEY, name text);
         CREATE VIEW ${S}.keyed AS SELECT id, name FROM ${S}.keyed_base;
         CREATE FUNCTION ${S}.keyed_insert() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN
           INSERT INTO ${S}.keyed_base VALUES (coalesce(NEW.id, 'generated'), NEW.name);
           IF NEW.name = 'lose the key' THEN NEW.id := NULL; ELSE NEW.id := coalesce(NEW.id, 'generated'); END IF;
           RETURN NEW;
         END $$;
         CREATE TRIGGER keyed_insert INSTEAD OF INSERT ON ${S}.keyed
           FOR EACH ROW EXECUTE FUNCTION ${S}.keyed_insert();`,
      );
      const keyed: ObjectBinding = {
        columns: [
          bindColumn({ isArray: false, name: "id", sourceType: "text" }),
          bindColumn({ isArray: false, name: "name", sourceType: "text" }),
        ],
        primaryKey: ["id"],
        schema,
        table: "keyed",
      };
      await assert.rejects(insertOne(source, keyed, { name: "lose the key" }), hasCode("query"));
      await assert.rejects(
        insertOne(source, keyed, { id: "é".repeat(1025), name: "too long" }),
        hasCode("validation"),
      );
      const kept = await insertOne(source, keyed, { id: "é".repeat(1024), name: "just fits" });
      assert.equal(kept.row.id, "é".repeat(1024));
      assert.equal(kept.fresh, true, "an id no row had came back unchanged");
      const rows = await admin.unsafe(`SELECT name FROM ${S}.keyed_base ORDER BY name`);
      assert.deepEqual(
        rows.map((row) => row.name),
        ["just fits"],
      );
    });

    test("an insert under a deferred key takes its place after a delete of that key in flight", async () => {
      // The unique check of a DEFERRABLE INITIALLY DEFERRED key runs at COMMIT, so the INSERT
      // alone wouldn't wait for the DELETE: the object's key does (the delete holds it
      // exclusively once its rows are locked; the insert, naming an id, asks for it exclusively
      // in its first statement), and the deferred check before its intent is recorded backs it
      // up. Its intent is recorded once the delete committed.
      await admin.unsafe(
        `CREATE TABLE ${S}.deferred (id int PRIMARY KEY DEFERRABLE INITIALLY DEFERRED, name text NOT NULL);
         INSERT INTO ${S}.deferred VALUES (5, 'old');`,
      );
      const deferred = idName("deferred");
      const order: string[] = [];
      const held = hookGate();
      const insertHook = new AbortController();
      const deleting = written(
        source.writer.delete(deferred, ["5"], async () => {
          await held.pass();
          order.push("delete");
          return null;
        }),
      );
      await held.reached();
      const inserting = insertOne(source, deferred, { id: 5, name: "new" }, () => {
        insertHook.abort();
        order.push("insert");
        return Promise.resolve(null);
      });
      // The insert waits for the delete (on the object's key), or its hook runs first.
      await Promise.race([lockWait("%pg_advisory_xact_lock((%"), once(insertHook.signal, "abort")]);
      held.open();
      assert.deepEqual(await deleting, { count: 1, recordIds: ["5"] });
      const inserted = await inserting;
      assert.equal(inserted.row.id, "5");
      assert.deepEqual(order, ["delete", "insert"], "in the order the database applied them");
      const rows = await admin.unsafe(`SELECT name FROM ${S}.deferred`);
      assert.deepEqual(
        rows.map((row) => row.name),
        ["new"],
      );
    });

    test("a prove on a read-only source waits for a delete of its records in flight", async () => {
      // Another source writes the same table: its delete holds the object's key exclusively until
      // its intent is recorded, so the prove (shared key, read-only too) waits, then finds no row.
      await admin.unsafe(
        `CREATE TABLE ${S}.proved (id int PRIMARY KEY, name text NOT NULL);
         INSERT INTO ${S}.proved VALUES (1, 'one'), (2, 'two');`,
      );
      const proved = idName("proved");
      const readOnly = sourceFor({ accessMode: "read_only" });
      const held = hookGate();
      const deleting = written(
        source.writer.delete(proved, ["1"], async () => {
          await held.pass();
          return null;
        }),
      );
      await held.reached();
      let proofs = 0;
      const proving = readOnly.writer.proveRecords(proved, ["1", "2"], () => {
        proofs += 1;
        return Promise.resolve();
      });
      try {
        await lockWait("%pg_advisory_xact_lock_shared((%");
      } finally {
        held.open();
      }
      assert.deepEqual(await deleting, { count: 1, recordIds: ["1"] });
      const matched = await proving;
      assert.deepEqual(
        matched.map(({ requested }) => requested),
        ["2"],
      );
      assert.equal(proofs, 1);
      await readOnly.close();
    });

    test("updateMany reads before a row deleted and created again while it waited for the lock", async () => {
      // The locked read waits for the delete, then skips the deleted row and can't see the new one
      // (its snapshot is older); the UPDATE, a statement of its own, finds and changes the new row.
      await admin.unsafe(
        `CREATE TABLE ${S}.reborn (id int PRIMARY KEY, name text NOT NULL);
         INSERT INTO ${S}.reborn VALUES (5, 'old'), (6, 'six');`,
      );
      const reborn = idName("reborn");
      const holder = await admin.reserve();
      try {
        await holder.unsafe("BEGIN");
        await holder.unsafe(`DELETE FROM ${S}.reborn WHERE id = 5`);
        await holder.unsafe(`INSERT INTO ${S}.reborn VALUES (5, 're-created')`);
        const updating = written(
          source.writer.updateMany(
            reborn,
            [
              { recordId: "6", values: { name: "six, updated" } },
              { recordId: "5", values: { name: "updated" } },
            ],
            noIntent,
          ),
        );
        await lockWait(`%${schema}%reborn%FOR NO KEY UPDATE%`);
        await holder.unsafe("COMMIT");
        const { before: rowsBefore, rows } = await updating;
        assert.deepEqual(
          [...rowsBefore].map(([id, row]) => [id, row.values.name]),
          [
            ["6", "six"],
            ["5", "re-created"],
          ],
          "before holds the row the UPDATE changed",
        );
        assert.deepEqual(
          rows.map((row) => [row.id, row.values.name]),
          [
            ["6", "six, updated"],
            ["5", "updated"],
          ],
        );
      } finally {
        holder.release();
      }
    });

    test("a delete locks its rows in key order: it waits behind an update instead of deadlocking", async () => {
      // Stored in descending key order, so a scan meets them from the highest id down; an update
      // locks them in key order. Held at row 1, the update waits there; a delete that locked as it
      // scanned would take rows 2…60 first, and the two would deadlock once row 1 frees (found
      // after deadlock_timeout, 1 s). Locking in key order, the delete queues behind the update.
      await admin.unsafe(
        `CREATE TABLE ${S}.queued (id int PRIMARY KEY, name text NOT NULL);
         INSERT INTO ${S}.queued SELECT i, 'Row ' || i FROM generate_series(60, 1, -1) AS i;`,
      );
      const queued = idName("queued");
      const ids = Array.from({ length: 60 }, (_, index) => String(index + 1));
      const holder = await admin.reserve();
      try {
        await holder.unsafe("BEGIN");
        await holder.unsafe(`SELECT 1 FROM ${S}.queued WHERE id = 1 FOR UPDATE`);
        const updating = written(
          source.writer.updateMany(
            queued,
            ids.map((recordId) => ({ recordId, values: { name: "updated" } })),
            noIntent,
          ),
        );
        await lockWait(`%${schema}%queued%FOR NO KEY UPDATE%`);
        const deleting = written(source.writer.delete(queued, ids, noIntent));
        await lockWait(`%${schema}%queued%ORDER BY%FOR UPDATE`);
        const released = Date.now();
        await holder.unsafe("COMMIT");
        const [updated, deleted] = await Promise.all([updating, deleting]);
        const tookMs = Date.now() - released;
        assert.equal(updated.rows.length, 60);
        assert.equal(deleted.count, 60);
        assert.ok(tookMs < 900, `both finished ${tookMs} ms after the lock freed: no deadlock`);
      } finally {
        holder.release();
      }
    });
  });

  describe("safety", () => {
    test("read-only sources refuse writes, in the writer and in the database", async () => {
      const readOnly = sourceFor({ accessMode: "read_only" });
      const deals = bindingOf("deals");
      const page = await readOnly.reader.list({
        cursor: null,
        filter: null,
        limit: 1,
        now: NOW,
        object: deals,
        search: null,
        select: ["title"],
        sorts: [],
        timeZone: "UTC",
      });
      assert.equal(page.rows.length, 1);
      await assert.rejects(insertOne(readOnly, deals, { title: "x" }), hasCode("read_only"));
      await assert.rejects(updateOne(readOnly, deals, "1", { title: "x" }), hasCode("read_only"));
      await assert.rejects(
        written(readOnly.writer.delete(deals, ["1"], noIntent)),
        hasCode("read_only"),
      );
      const sql = await getExternalPool(connection(), { allowPrivateHosts: true });
      await assert.rejects(
        runTransaction(
          { side: { kind: "app" }, sql, user: "test" },
          { accessMode: "read_only", statementTimeoutMs: 5000 },
          {},
          (scope) => scope.execute({ params: [], text: `DELETE FROM ${S}.deals WHERE id = 1` }),
        ),
        hasCode("read_only"),
      );
      const [still] = await admin.unsafe(`SELECT count(*)::int AS n FROM ${S}.deals WHERE id = 1`);
      assert.equal(still?.n, 1);
    });

    test("statement timeouts surface as timeout errors", async () => {
      const impatient = sourceFor({ statementTimeoutMs: 200 });
      const started = Date.now();
      await assert.rejects(
        impatient.reader.list({
          cursor: null,
          filter: null,
          limit: 1,
          now: NOW,
          object: bindingOf("slow"),
          search: null,
          select: ["slept"],
          sorts: [],
          timeZone: "UTC",
        }),
        hasCode("timeout"),
      );
      assert.ok(Date.now() - started < 900, "cancelled by the server, not after the sleep");
    });
  });

  test("an evicted pool reopens on the next call", async () => {
    const temporary = sourceFor();
    const first = await temporary.reader.test();
    assert.equal(first.ok, true);
    await temporary.close();
    const second = await temporary.reader.test();
    assert.equal(second.ok, true);
    await temporary.close();
  });
});
