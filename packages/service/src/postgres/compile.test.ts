import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  compileFilter,
  compileSearch,
  createFilterContext,
  MAX_RECORD_IDS,
  recordMembership,
} from "./compile-filter.ts";
import {
  compileCappedCount,
  compileDelete,
  compileGetMany,
  compileInsert,
  compileInsertBatch,
  compileKeyCheck,
  compileList,
  compileLockMatches,
  compileMatchIds,
  compileUpdate,
  compileUpdateBatch,
  nextCursorOf,
  readRow,
  REQUESTED_ALIAS,
} from "./compile.ts";
import { encodeCursor } from "./cursor.ts";
import type { ListQuery, ObjectBinding, SourceCondition, SourceFilter } from "./source.ts";
import { arrayLiteral, createParamList, escapeLike, quoteIdent } from "./sql.ts";

const deals: ObjectBinding = {
  columns: [
    { column: "id", isArray: false, kind: "number", sourceType: "int8" },
    { column: "title", isArray: false, kind: "text", sourceType: "text" },
    { column: "score", isArray: false, kind: "number", sourceType: "int4" },
    { column: "probability", isArray: false, kind: "number", sourceType: "float8" },
    { column: "amount", isArray: false, kind: "number", sourceType: "numeric" },
    { column: "won", isArray: false, kind: "boolean", sourceType: "bool" },
    { column: "due", isArray: false, kind: "date", sourceType: "date" },
    { column: "closed_at", isArray: false, kind: "timestamp", sourceType: "timestamptz" },
    { column: "local_at", isArray: false, kind: "timestamp", sourceType: "timestamp" },
    { column: "owner_id", isArray: false, kind: "uuid", sourceType: "uuid" },
    { column: "stage", isArray: false, kind: "enum", sourceType: '"crm"."stage"' },
    { column: "tags", isArray: true, kind: "text", sourceType: "text" },
    { column: "stages", isArray: true, kind: "enum", sourceType: '"crm"."stage"' },
    { column: "meta", isArray: false, kind: "json", sourceType: "jsonb" },
    { column: "ip", isArray: false, kind: "other", sourceType: "inet" },
    { column: 'we"ird', isArray: false, kind: "text", sourceType: "text" },
  ],
  keyColumns: ["id"],
  schema: "crm",
  table: "deals",
};

const notes: ObjectBinding = {
  columns: [
    { column: "deal_id", isArray: false, kind: "number", sourceType: "int8" },
    { column: "day", isArray: false, kind: "date", sourceType: "date" },
    { column: "body", isArray: false, kind: "text", sourceType: "text" },
  ],
  keyColumns: ["deal_id", "day"],
  schema: "crm",
  table: "notes",
};

const VALIDATION_ERROR = { code: "validation", name: "DataSourceError" };

const MISSING_VALUE = {
  ...VALIDATION_ERROR,
  message: / needs (?:a|two|a from or to) value| expects a relative date/u,
};

const NOW = new Date("2024-03-09T12:00:00Z");

const where = (
  conditions: SourceFilter["conditions"],
  options: { join?: "and" | "or"; object?: ObjectBinding; timeZone?: string } = {},
) => {
  const params = createParamList();

  const context = createFilterContext(options.object ?? deals, params, {
    now: NOW,
    timeZone: options.timeZone ?? "UTC",
  });

  const text = compileFilter(context, { conditions, join: options.join ?? "and" });

  return { params: params.values, text };
};

const condition = (
  column: string,
  operator: SourceCondition["operator"],
  value: string | string[] = "",
) => ({ column, operator, value });

const one = (
  column: string,
  operator: Parameters<typeof condition>[1],
  value?: string | string[],
) => where([condition(column, operator, value)]);

const listQuery = (overrides: Partial<ListQuery> = {}) =>
  ({
    cursor: null,
    filter: null,
    limit: 2,
    now: NOW,
    object: deals,
    search: null,
    select: ["title"],
    sorts: [],
    timeZone: "UTC",
    ...overrides,
  }) satisfies ListQuery;

const membership = (recordIds: string[], object = deals) => {
  const params = createParamList();
  const text = recordMembership(params, object, recordIds);

  return { params: params.values, text };
};

const sorted = (cursor: string | null) =>
  listQuery({
    cursor,
    limit: 1,
    sorts: [
      { column: "amount", direction: "desc" },
      { column: "title", direction: "asc" },
    ],
  });

const cursorAfter = (sorts: (string | null)[], key: string[]) => {
  const first = compileList(sorted(null));

  return nextCursorOf(first, [
    { k0: key[0] ?? "", s0: sorts[0] ?? null, s1: sorts[1] ?? null, v0: "x", v1: "x" },
    { k0: "999", s0: null, s1: null, v0: "y", v1: "y" },
  ]);
};

describe("sql helpers", () => {
  test("quoteIdent doubles quotes and rejects NUL and empty names", () => {
    assert.equal(quoteIdent("plain"), '"plain"');
    assert.equal(quoteIdent('we"ird'), '"we""ird"');
    assert.equal(quoteIdent("a.b"), '"a.b"');
    assert.throws(() => quoteIdent(""), VALIDATION_ERROR);
    assert.throws(() => quoteIdent("a\u0000b"), VALIDATION_ERROR);
  });

  test("escapeLike escapes wildcards and the escape character", () => {
    assert.equal(escapeLike("50%_off!"), "50!%!_off!!");
  });

  test("arrayLiteral quotes every element", () => {
    assert.equal(arrayLiteral(["a", 'b"c', "d\\e", null, ""]), '{"a","b\\"c","d\\\\e",NULL,""}');
    assert.equal(arrayLiteral([]), "{}");
  });
});

describe("text operators", () => {
  test("iLike escapes wildcards and is case-insensitive", () => {
    assert.deepEqual(one("title", "iLike", "50%_off"), {
      params: ["%50!%!_off%"],
      text: `"title" ILIKE $1::text ESCAPE '!'`,
    });
  });

  test("notILike includes NULL rows", () => {
    assert.deepEqual(one("title", "notILike", "x"), {
      params: ["%x%"],
      text: `("title" IS NULL OR "title" NOT ILIKE $1::text ESCAPE '!')`,
    });
  });

  test("startsWith / endsWith anchor the pattern", () => {
    assert.deepEqual(one("title", "startsWith", "ac").params, ["ac%"]);
    assert.deepEqual(one("title", "endsWith", "me").params, ["%me"]);
  });

  test("eq is exact; ne includes NULL", () => {
    assert.deepEqual(one("title", "eq", "Acme"), { params: ["Acme"], text: `"title" = $1::text` });
    assert.deepEqual(one("title", "ne", "Acme"), {
      params: ["Acme"],
      text: `"title" IS DISTINCT FROM $1::text`,
    });
  });

  test("inArray / notInArray bind one array; notInArray includes NULL", () => {
    assert.deepEqual(one("title", "inArray", ["a", "b"]), {
      params: ['{"a","b"}'],
      text: `"title" = ANY($1::text::text[])`,
    });
    assert.deepEqual(one("title", "notInArray", ["a"]), {
      params: ['{"a"}'],
      text: `("title" IS NULL OR NOT ("title" = ANY($1::text::text[])))`,
    });
  });

  test("enums and unknown types compare by text; LIKE casts to text", () => {
    assert.equal(one("stage", "eq", "won").text, `"stage"::text = $1::text`);
    assert.equal(one("ip", "inArray", ["10.0.0.1"]).text, `"ip"::text = ANY($1::text::text[])`);
    assert.equal(one("stage", "iLike", "w").text, `"stage"::text ILIKE $1::text ESCAPE '!'`);
    assert.equal(one("meta", "iLike", "w").text, `"meta"::text ILIKE $1::text ESCAPE '!'`);
  });

  test("uuid compares natively and validates values", () => {
    const id = "0b6f3d1e-6a4b-4b1e-9f43-6f1c2f2d9a10";
    assert.deepEqual(one("owner_id", "eq", id), {
      params: [id],
      text: `"owner_id" = $1::text::uuid`,
    });
    assert.throws(() => one("owner_id", "eq", "nope"), VALIDATION_ERROR);
    assert.throws(() => one("owner_id", "inArray", [id, "nope"]), VALIDATION_ERROR);
  });

  test("operators that do not apply are rejected", () => {
    assert.throws(() => one("title", "gt", "a"), VALIDATION_ERROR);
    assert.throws(() => one("meta", "eq", "{}"), VALIDATION_ERROR);
    assert.throws(() => one("stage", "isRelativeToToday", "1 days"), VALIDATION_ERROR);
  });
});

describe("number operators", () => {
  test("integer columns compare against int8 for integral values, else numeric", () => {
    assert.deepEqual(one("score", "eq", "5"), { params: ["5"], text: `"score" = $1::text::int8` });
    assert.deepEqual(one("score", "lt", "2.5"), {
      params: ["2.5"],
      text: `"score" < $1::text::numeric`,
    });
    assert.equal(one("score", "gte", "99999999999999999999").text, `"score" >= $1::text::numeric`);
    assert.equal(one("probability", "lte", "0.5").text, `"probability" <= $1::text::float8`);
    assert.equal(one("amount", "gt", "100").text, `"amount" > $1::text::numeric`);
    assert.equal(one("amount", "ne", "1").text, `"amount" IS DISTINCT FROM $1::text::numeric`);
  });

  test("isBetween is inclusive and either side may be open", () => {
    assert.deepEqual(one("amount", "isBetween", ["10", "20"]), {
      params: ["10", "20"],
      text: `("amount" >= $1::text::numeric AND "amount" <= $2::text::numeric)`,
    });
    assert.deepEqual(one("amount", "isBetween", ["", "20"]), {
      params: ["20"],
      text: `"amount" <= $1::text::numeric`,
    });
    assert.deepEqual(one("amount", "isBetween", ["10", " "]), {
      params: ["10"],
      text: `"amount" >= $1::text::numeric`,
    });
    assert.throws(() => one("amount", "isBetween", "10"), VALIDATION_ERROR);
  });

  test("lists validate every value", () => {
    assert.deepEqual(one("score", "notInArray", ["1", "2"]), {
      params: ['{"1","2"}'],
      text: `("score" IS NULL OR NOT ("score" = ANY($1::text::int8[])))`,
    });
  });

  test("rejects NaN, text and infinity", () => {
    for (const value of ["NaN", "abc", "Infinity", "1e", "--1"]) {
      assert.throws(() => one("amount", "eq", value), VALIDATION_ERROR, value);
    }
  });
});

describe("boolean operators", () => {
  test("eq / ne take true or false; an empty checkbox counts as false", () => {
    assert.deepEqual(one("won", "eq", "true"), { params: [], text: `"won" IS TRUE` });
    assert.deepEqual(one("won", "eq", "false"), { params: [], text: `"won" IS NOT TRUE` });
    assert.deepEqual(one("won", "ne", "true"), { params: [], text: `"won" IS NOT TRUE` });
    assert.deepEqual(one("won", "ne", "false"), { params: [], text: `"won" IS TRUE` });
    assert.throws(() => one("won", "eq", "yes"), VALIDATION_ERROR);
    assert.throws(() => one("won", "lt", "true"), VALIDATION_ERROR);
  });
});

describe("date operators", () => {
  test("date columns compare calendar days with half-open ranges", () => {
    assert.deepEqual(one("due", "eq", "2024-03-09"), {
      params: ["2024-03-09"],
      text: `("due" >= $1::text::date AND "due" < $1::text::date + 1)`,
    });
    assert.equal(
      one("due", "ne", "2024-03-09").text,
      `("due" IS NULL OR "due" < $1::text::date OR "due" >= $1::text::date + 1)`,
    );
    assert.equal(one("due", "lt", "2024-03-09").text, `"due" < $1::text::date`);
    assert.equal(one("due", "lte", "2024-03-09").text, `"due" < $1::text::date + 1`);
    assert.equal(one("due", "gt", "2024-03-09").text, `"due" >= $1::text::date + 1`);
    assert.equal(one("due", "gte", "2024-03-09").text, `"due" >= $1::text::date`);
    assert.throws(() => one("due", "eq", "2024-02-30"), VALIDATION_ERROR);
    assert.throws(() => one("due", "eq", "2024-03-09T10:00:00Z"), VALIDATION_ERROR);
  });

  test("timestamptz day bounds are local midnights in the query's zone", () => {
    assert.deepEqual(
      where([condition("closed_at", "eq", "2024-03-09")], { timeZone: "America/New_York" }),
      {
        params: ["2024-03-09", "America/New_York"],
        text: `("closed_at" >= (($1::text::date)::timestamp AT TIME ZONE $2::text) AND "closed_at" < (($1::text::date + 1)::timestamp AT TIME ZONE $2::text))`,
      },
    );
  });

  test("timestamp without zone is treated as UTC wall time", () => {
    assert.equal(
      one("local_at", "gte", "2024-03-09").text,
      `"local_at" >= ((($1::text::date)::timestamp AT TIME ZONE $2::text) AT TIME ZONE 'UTC')`,
    );
  });

  test("timestamp columns also accept exact instants", () => {
    assert.deepEqual(one("closed_at", "gt", "2024-03-09T10:00:00Z"), {
      params: ["2024-03-09T10:00:00Z"],
      text: `"closed_at" > $1::text::timestamptz`,
    });
  });

  test("isBetween covers both days", () => {
    assert.deepEqual(one("due", "isBetween", ["2024-01-01", "2024-01-31"]), {
      params: ["2024-01-01", "2024-01-31"],
      text: `("due" >= $1::text::date AND "due" < $2::text::date + 1)`,
    });
  });

  test("isRelativeToToday is a one-unit window in the query's zone", () => {
    assert.deepEqual(
      where([condition("due", "isRelativeToToday", "-2 weeks")], { timeZone: "Europe/Paris" }),
      {
        params: ["-2", NOW.toISOString(), "Europe/Paris"],
        text: `("due" >= (($2::text::timestamptz AT TIME ZONE $3::text)::date + make_interval(weeks => $1::text::int4))::date AND "due" < ((($2::text::timestamptz AT TIME ZONE $3::text)::date + make_interval(weeks => $1::text::int4))::date + make_interval(weeks => 1))::date)`,
      },
    );
    const weekAgo = one("due", "isRelativeToToday", "-7 days");
    assert.deepEqual(weekAgo.params, ["-7", NOW.toISOString(), "UTC"]);
    assert.match(
      weekAgo.text ?? "",
      /make_interval\(days => \$1::text::int4\)\)::date \+ make_interval\(days => 1\)/u,
    );
    assert.equal(one("due", "isRelativeToToday", "1 month").params[0], "1");
    assert.throws(() => one("due", "isRelativeToToday", "1 fortnight"), VALIDATION_ERROR);
  });

  test("unknown time zones are rejected", () => {
    assert.throws(
      () => compileList(listQuery({ timeZone: "Mars/Olympus_Mons" })),
      VALIDATION_ERROR,
    );
    assert.throws(() => compileList(listQuery({ timeZone: "UTC'; --" })), VALIDATION_ERROR);
  });
});

describe("array operators", () => {
  test("inArray means overlap; notInArray includes NULL", () => {
    assert.deepEqual(one("tags", "inArray", ["a", "b"]), {
      params: ['{"a","b"}'],
      text: `"tags" && $1::text::text[]`,
    });
    assert.equal(
      one("tags", "notInArray", ["a"]).text,
      `("tags" IS NULL OR NOT ("tags" && $1::text::text[]))`,
    );
  });

  test("enum arrays overlap by text", () => {
    assert.equal(one("stages", "inArray", ["won"]).text, `"stages"::text[] && $1::text::text[]`);
  });

  test("other operators are rejected", () => {
    assert.throws(() => one("tags", "eq", "a"), VALIDATION_ERROR);
  });
});

describe("emptiness", () => {
  test("per kind", () => {
    assert.equal(one("title", "isEmpty").text, `("title" IS NULL OR "title"::text = '')`);
    assert.equal(one("title", "isNotEmpty").text, `NOT ("title" IS NULL OR "title"::text = '')`);
    assert.equal(one("tags", "isEmpty").text, `("tags" IS NULL OR cardinality("tags") = 0)`);
    assert.equal(
      one("meta", "isEmpty").text,
      `("meta" IS NULL OR "meta"::jsonb IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb))`,
    );
    assert.equal(one("amount", "isEmpty").text, `"amount" IS NULL`);
    assert.equal(one("amount", "isNotEmpty").text, `"amount" IS NOT NULL`);
  });
});

const onPath = (operator: SourceCondition["operator"], value: string | string[] = "") =>
  where([{ ...condition("meta", operator, value), path: ["address", "city"] }]);

const companies: ObjectBinding = {
  columns: [
    { column: "id", isArray: false, kind: "number", sourceType: "int8" },
    { column: "industry", isArray: false, kind: "text", sourceType: "text" },
    { column: "profile", isArray: false, kind: "json", sourceType: "jsonb" },
  ],
  keyColumns: ["id"],
  schema: "crm",
  table: "companies",
};

const throughCompany = (inner: SourceCondition) => ({
  condition: inner,
  on: [{ column: "score", target: "id" }],
  target: companies,
});

describe("json paths", () => {
  test("compare the text at the path, the path one bound text[]", () => {
    assert.deepEqual(onPath("eq", "Berlin"), {
      params: ['{"address","city"}', "Berlin"],
      text: `("meta" #>> $1::text::text[]) = $2::text`,
    });
    assert.equal(
      onPath("ne", "Berlin").text,
      `("meta" #>> $1::text::text[]) IS DISTINCT FROM $2::text`,
    );
    assert.deepEqual(onPath("iLike", "ber_"), {
      params: ['{"address","city"}', "%ber!_%"],
      text: `("meta" #>> $1::text::text[]) ILIKE $2::text ESCAPE '!'`,
    });
    assert.equal(
      onPath("notILike", "x").text,
      `(("meta" #>> $1::text::text[]) IS NULL OR ("meta" #>> $1::text::text[]) NOT ILIKE $2::text ESCAPE '!')`,
    );
  });

  test("exists: the path holds a value other than null or empty text", () => {
    assert.equal(
      onPath("isNotEmpty").text,
      `NULLIF(("meta" #>> $1::text::text[]), '') IS NOT NULL`,
    );
    assert.equal(onPath("isEmpty").text, `NULLIF(("meta" #>> $1::text::text[]), '') IS NULL`);
  });

  test("a key is a value, never spliced", () => {
    const { params, text } = where([
      { ...condition("meta", "eq", "x"), path: ['a"}; DROP TABLE x; --'] },
    ]);

    assert.equal(text, `("meta" #>> $1::text::text[]) = $2::text`);
    assert.deepEqual(params, ['{"a\\"}; DROP TABLE x; --"}', "x"]);
  });

  test("only a json column takes a path, and only text operators", () => {
    assert.throws(
      () => where([{ ...condition("title", "eq", "x"), path: ["a"] }]),
      VALIDATION_ERROR,
    );
    assert.throws(() => onPath("gt", "3"), VALIDATION_ERROR);
    assert.throws(() => onPath("eq", ""), MISSING_VALUE);
  });
});

describe("related records", () => {
  test("compile to EXISTS on the target, its columns named by an alias", () => {
    assert.deepEqual(where([throughCompany(condition("industry", "eq", "software"))]), {
      params: ["software"],
      text: `EXISTS (SELECT 1 FROM "crm"."companies" AS "~related" WHERE "~related"."id" = "crm"."deals"."score" AND "~related"."industry" = $1::text)`,
    });
  });

  test("take every operator the target's field does, a path included", () => {
    assert.equal(
      where([throughCompany(condition("industry", "isEmpty"))]).text,
      `EXISTS (SELECT 1 FROM "crm"."companies" AS "~related" WHERE "~related"."id" = "crm"."deals"."score" AND ("~related"."industry" IS NULL OR "~related"."industry"::text = ''))`,
    );
    assert.equal(
      where([throughCompany({ ...condition("profile", "eq", "Berlin"), path: ["city"] })]).text,
      `EXISTS (SELECT 1 FROM "crm"."companies" AS "~related" WHERE "~related"."id" = "crm"."deals"."score" AND ("~related"."profile" #>> $1::text::text[]) = $2::text)`,
    );
  });

  test("a self-reference compares the alias with the outer table", () => {
    const { text } = where([
      {
        condition: condition("title", "eq", "a"),
        on: [{ column: "score", target: "id" }],
        target: deals,
      },
    ]);

    assert.match(
      text ?? "",
      /^EXISTS \(SELECT 1 FROM "crm"."deals" AS "~related" WHERE "~related"."id" = "crm"."deals"."score" AND "~related"."title" = \$1::text\)$/u,
    );
  });

  test("name only the bindings' columns", () => {
    assert.throws(() => where([throughCompany(condition("title", "eq", "a"))]), VALIDATION_ERROR);
    assert.throws(
      () =>
        where([
          {
            ...throughCompany(condition("industry", "eq", "a")),
            on: [{ column: "gone", target: "id" }],
          },
        ]),
      VALIDATION_ERROR,
    );
  });
});

describe("groups", () => {
  test("joins with and/or", () => {
    assert.deepEqual(
      where([condition("score", "eq", "1"), condition("won", "eq", "true")], { join: "or" }),
      { params: ["1"], text: `("score" = $1::text::int8 OR "won" IS TRUE)` },
    );
  });

  test("a condition missing its value is refused, never left out of the WHERE", () => {
    const missing: SourceCondition[] = [
      ...["title", "score", "won", "due", "owner_id", "stage"].flatMap((column) => [
        condition(column, "eq", ""),
        condition(column, "eq", []),
      ]),
      condition("title", "iLike", ""),
      condition("title", "notILike", ""),
      condition("title", "startsWith", ""),
      condition("score", "gt", ""),
      condition("due", "lte", ""),
      ...["title", "stage", "score", "tags"].flatMap((column) => [
        condition(column, "inArray", []),
        condition(column, "notInArray", ["", ""]),
        condition(column, "inArray", ""),
      ]),
      ...["score", "due"].flatMap((column) => [
        condition(column, "isBetween", ["", ""]),
        condition(column, "isBetween", [" ", ""]),
      ]),
      condition("due", "isRelativeToToday", ""),
      condition("due", "isRelativeToToday", "  "),
    ];

    for (const entry of missing) {
      const what = `${entry.column} ${entry.operator} ${JSON.stringify(entry.value)}`;
      assert.throws(() => where([entry]), MISSING_VALUE, what);
      assert.throws(() => where([condition("won", "eq", "true"), entry]), MISSING_VALUE, what);
    }

    assert.throws(() => one("title", "iLike", ""), {
      column: "title",
      message: 'A filter on "title" needs a value.',
    });
    assert.throws(() => one("score", "isBetween", ["", ""]), {
      message: '"is between" on "score" needs a from or to value.',
    });
  });

  test("a blank is no value: beside one in a list it is left out, and spaces are text", () => {
    assert.deepEqual(one("title", "inArray", ["a", ""]), {
      params: ['{"a"}'],
      text: `"title" = ANY($1::text::text[])`,
    });
    assert.deepEqual(one("title", "eq", " "), { params: [" "], text: `"title" = $1::text` });
    assert.throws(() => one("score", "eq", " "), VALIDATION_ERROR);
  });

  test("only binding columns may be named", () => {
    assert.throws(() => one("missing", "eq", "x"), VALIDATION_ERROR);
    assert.throws(() => one('title"; DROP TABLE x; --', "eq", "x"), VALIDATION_ERROR);
  });

  test("a source type is never spliced: an unknown one compares as text", () => {
    const tampered: ObjectBinding = {
      ...deals,
      columns: [
        { column: "title", isArray: false, kind: "other", sourceType: "text); DROP TABLE x; --" },
      ],
    };

    assert.deepEqual(where([condition("title", "eq", "x")], { object: tampered }), {
      params: ["x"],
      text: `"title"::text = $1::text`,
    });
  });

  test("nested groups compile in parentheses, every value bound", () => {
    assert.deepEqual(
      where([
        { conditions: [condition("title", "eq", "a"), condition("score", "gt", "3")], join: "or" },
        condition("won", "eq", "true"),
      ]),
      {
        params: ["a", "3"],
        text: `(("title" = $1::text OR "score" > $2::text::int8) AND "won" IS TRUE)`,
      },
    );
    assert.deepEqual(where([{ conditions: [], join: "or" }, condition("won", "eq", "true")]), {
      params: [],
      text: `"won" IS TRUE`,
    });
  });

  test("identifiers are quoted", () => {
    assert.equal(one('we"ird', "eq", "x").text, `"we""ird" = $1::text`);
  });
});

describe("record membership", () => {
  test("single-column keys compare natively", () => {
    assert.deepEqual(membership(["1", "2"]), {
      params: ['{"1","2"}'],
      text: `"id" = ANY($1::text::int8[])`,
    });
  });

  test("composite keys match tuples", () => {
    assert.deepEqual(membership(['["1","2024-01-01"]', '["2","2024-01-02"]'], notes), {
      params: ['{"1","2"}', '{"2024-01-01","2024-01-02"}'],
      text: `("deal_id", "day") IN (SELECT * FROM unnest($1::text::int8[], $2::text::date[]))`,
    });
  });

  test("validates ids and caps their number", () => {
    assert.throws(() => membership(["abc"]), VALIDATION_ERROR);
    assert.throws(() => membership(['["1"]'], notes), VALIDATION_ERROR);
    const tooMany = Array.from({ length: MAX_RECORD_IDS + 1 }, (_, index) => String(index));
    assert.throws(() => membership(tooMany), VALIDATION_ERROR);
    assert.throws(() => membership(["1"], { ...deals, keyColumns: null }), VALIDATION_ERROR);
  });
});

describe("search", () => {
  test("ORs a case-insensitive match across columns by their text", () => {
    const params = createParamList();

    const text = compileSearch(createFilterContext(deals, params, { now: NOW, timeZone: "UTC" }), {
      columns: ["title", "score"],
      text: " 5%_ ",
    });

    assert.equal(
      text,
      `("title"::text ILIKE $1::text ESCAPE '!' OR "score"::text ILIKE $1::text ESCAPE '!')`,
    );
    assert.deepEqual(params.values, ["%5!%!_%"]);
  });

  test("blank search is no condition", () => {
    const context = createFilterContext(deals, createParamList(), { now: NOW, timeZone: "UTC" });
    assert.equal(compileSearch(context, { columns: ["title"], text: "  " }), null);
    assert.equal(compileSearch(context, null), null);
  });

  test("text with no column to search matches nothing", () => {
    const context = createFilterContext(deals, createParamList(), { now: NOW, timeZone: "UTC" });
    assert.equal(compileSearch(context, { columns: [], text: "acme" }), "FALSE");
  });
});

describe("list", () => {
  test("orders by sorts then key, NULL as the largest value", () => {
    const compiled = compileList(
      listQuery({
        sorts: [
          { column: "amount", direction: "desc" },
          { column: "title", direction: "asc" },
        ],
      }),
    );

    assert.equal(
      compiled.text,
      `SELECT "title"::text AS "v0", "id"::text AS "v1", ("id")::text AS "k0", ("amount")::text AS "s0", ("title")::text AS "s1" FROM "crm"."deals" ORDER BY "amount" DESC NULLS FIRST, "title" ASC NULLS LAST, "id" ASC LIMIT $1::text::int8`,
    );
    assert.deepEqual(compiled.params, ["3"]);
  });

  test("selects arrays as JSON of element texts and unknown types by text", () => {
    const compiled = compileList(listQuery({ select: ["tags", "ip", "meta"] }));
    assert.match(compiled.text, /array_to_json\("tags"::text\[\]\)::text AS "v0"/u);
    assert.match(compiled.text, /"ip"::text AS "v1"/u);
  });

  test("validates the page size and sorts", () => {
    assert.throws(() => compileList(listQuery({ limit: 0 })), VALIDATION_ERROR);
    assert.throws(() => compileList(listQuery({ limit: 201 })), VALIDATION_ERROR);
    assert.throws(
      () => compileList(listQuery({ sorts: [{ column: "nope", direction: "asc" }] })),
      VALIDATION_ERROR,
    );
    assert.throws(
      () =>
        compileList(
          listQuery({
            sorts: Array.from({ length: 6 }, () => ({
              column: "title",
              direction: "asc" as const,
            })),
          }),
        ),
      VALIDATION_ERROR,
    );
  });

  test("reads rows back into ids and normalized values", () => {
    const compiled = compileList(listQuery({ select: ["title", "amount", "tags"] }));

    const row = readRow(compiled.plan, {
      k0: "7",
      v0: "Acme",
      v1: "12.50",
      v2: '["a"]',
      v3: "7",
    });

    assert.deepEqual(row, { id: "7", values: { amount: 12.5, id: 7, tags: ["a"], title: "Acme" } });
  });
});

describe("keyset paging", () => {
  test("no next cursor on the last page", () => {
    const first = compileList(sorted(null));
    assert.equal(nextCursorOf(first, [{ k0: "1", s0: "1", s1: "a", v0: "a", v1: "1" }]), null);
  });

  test("builds an OR chain respecting directions (values set)", () => {
    const compiled = compileList(sorted(cursorAfter(["10", "b"], ["5"])));
    assert.match(
      compiled.text,
      / WHERE \("amount" < \$1::text::numeric OR \("amount" = \$1::text::numeric AND \("title" > \$2::text OR "title" IS NULL\)\) OR \("amount" = \$1::text::numeric AND "title" = \$2::text AND "id" > \$3::text::int8\)\) ORDER BY/u,
    );
    assert.deepEqual(compiled.params, ["10", "b", "5", "2"]);
  });

  test("handles NULL cursor values (NULL sorts last ascending, first descending)", () => {
    const compiled = compileList(sorted(cursorAfter([null, null], ["5"])));
    assert.match(
      compiled.text,
      / WHERE \("amount" IS NOT NULL OR \("amount" IS NULL AND "title" IS NULL AND "id" > \$1::text::int8\)\) ORDER BY/u,
    );
  });

  test("composite keys compare as a row", () => {
    const first = compileList(listQuery({ limit: 1, object: notes, select: ["body"] }));

    const cursor = nextCursorOf(first, [
      { k0: "1", k1: "2024-01-01", v0: "a", v1: "1", v2: "2024-01-01" },
      { k0: "2", k1: "2024-01-02", v0: "b", v1: "2", v2: "2024-01-02" },
    ]);

    const next = compileList(listQuery({ cursor, limit: 1, object: notes, select: ["body"] }));
    assert.match(
      next.text,
      / WHERE \("deal_id", "day"\) > \(\$1::text::int8, \$2::text::date\) ORDER BY "deal_id" ASC, "day" ASC/u,
    );
  });

  test("a NULL key part pages like an ascending sort, after which nothing orders", () => {
    const first = compileList(listQuery({ limit: 1, object: notes, select: ["body"] }));

    const cursor = nextCursorOf(first, [
      { k0: "1", k1: null, v0: "a", v1: "1", v2: null },
      { k0: "2", k1: "2024-01-02", v0: "b", v1: "2", v2: "2024-01-02" },
    ]);

    const next = compileList(listQuery({ cursor, limit: 1, object: notes, select: ["body"] }));
    assert.match(
      next.text,
      / WHERE \("deal_id" > \$1::text::int8 OR "deal_id" IS NULL\) ORDER BY/u,
    );

    const alone = nextCursorOf(compileList(listQuery({ limit: 1 })), [{ k0: null }, { k0: "2" }]);
    assert.match(
      compileList(listQuery({ cursor: alone, limit: 1 })).text,
      / WHERE FALSE ORDER BY/u,
    );
  });

  test("rejects tampered, foreign or oversized cursors", () => {
    const cursor = cursorAfter(["10", "b"], ["5"]);
    assert.ok(cursor !== null && cursor !== "");
    const otherSorts = listQuery({ cursor, sorts: [{ column: "title", direction: "asc" }] });
    assert.throws(() => compileList(otherSorts), VALIDATION_ERROR);
    assert.throws(() => compileList(sorted(`${cursor}x`)), VALIDATION_ERROR);
    assert.throws(() => compileList(sorted("not a cursor!")), VALIDATION_ERROR);
    assert.throws(() => compileList(sorted("a".repeat(9000))), VALIDATION_ERROR);
    const mismatchedCursor = encodeCursor({ key: ["1", "2"], kind: "keyset", sorts: [null] }, "x");
    assert.throws(() => compileList(sorted(mismatchedCursor)), VALIDATION_ERROR);
  });

  test("keyless objects page by offset", () => {
    const keyless = { ...deals, keyColumns: null };
    const first = compileList(listQuery({ limit: 1, object: keyless }));
    const cursor = nextCursorOf(first, [{ v0: "a" }, { v0: "b" }]);
    const next = compileList(listQuery({ cursor, limit: 1, object: keyless }));
    assert.match(next.text, / LIMIT \$1::text::int8 OFFSET \$2::text::int8$/u);
    assert.deepEqual(next.params.slice(-1), ["1"]);
    assert.throws(() => compileList(listQuery({ cursor, limit: 1 })), VALIDATION_ERROR);
  });

  test("keyless objects break sort ties by each selected text, in byte order", () => {
    const keyless = { ...deals, keyColumns: null };

    const sortedByScore = listQuery({
      object: keyless,
      select: ["title", "tags"],
      sorts: [{ column: "score", direction: "desc" }],
    });

    assert.match(
      compileList(sortedByScore).text,
      / ORDER BY "score" DESC NULLS FIRST, \("title"::text\) COLLATE "C" ASC, \(array_to_json\("tags"::text\[\]\)::text\) COLLATE "C" ASC LIMIT /u,
    );
    const cursor = nextCursorOf(compileList({ ...sortedByScore, limit: 1 }), [{}, {}]);
    assert.throws(
      () => compileList({ ...sortedByScore, cursor, select: ["title"] }),
      VALIDATION_ERROR,
    );
    assert.ok(compileList({ ...sortedByScore, cursor }).text.endsWith("OFFSET $2::text::int8"));
  });
});

describe("other statements", () => {
  test("capped count", () => {
    const compiled = compileCappedCount(
      {
        filter: { conditions: [condition("won", "eq", "true")], join: "and" },
        now: NOW,
        object: deals,
        search: null,
        timeZone: "UTC",
      },
      100,
    );

    assert.deepEqual(compiled, {
      params: ["101"],
      text: `SELECT count(*)::text AS "n" FROM (SELECT 1 FROM "crm"."deals" WHERE "won" IS TRUE LIMIT $1::text::int8) AS capped`,
    });
  });

  test("insert binds only the given columns", () => {
    const compiled = compileInsert(deals, { tags: ["a", "b"], title: "Acme" });
    assert.match(
      compiled.text,
      /^INSERT INTO "crm"\."deals" \("tags", "title"\) VALUES \(\$1::text::text\[\], \$2::text\) RETURNING /u,
    );
    assert.deepEqual(compiled.params, ['{"a","b"}', "Acme"]);
    assert.match(
      compileInsert(deals, {}).text,
      /^INSERT INTO "crm"\."deals" DEFAULT VALUES RETURNING /u,
    );
    assert.throws(() => compileInsert(deals, { nope: 1 }), VALIDATION_ERROR);
    assert.throws(() => compileInsert(deals, { amount: "lots" }), VALIDATION_ERROR);
  });

  test("update targets one key", () => {
    const compiled = compileUpdate(notes, '["1","2024-01-01"]', { body: "x" });
    assert.match(
      compiled.text,
      /^UPDATE "crm"\."notes" SET "body" = \$1::text WHERE \("deal_id", "day"\) IN \(SELECT \* FROM unnest\(\$2::text::int8\[\], \$3::text::date\[\]\)\) RETURNING /u,
    );
    assert.throws(() => compileUpdate(deals, "1", {}), VALIDATION_ERROR);
  });

  test("a batch writes its rows in one statement, a list per column", () => {
    const updated = compileUpdateBatch(notes, [
      { recordId: '["1","2024-01-01"]', values: { body: "x" } },
      { recordId: '["2","2024-01-02"]', values: { body: null } },
    ]);

    assert.match(
      updated.text,
      /^UPDATE "crm"\."notes" SET "body" = "~match"\."~c0" FROM unnest\(\$1::text::text\[\], \$2::text::text\[\], \$3::text::text\[\], \$4::text::text\[\]\) AS "~match"\("~requested", "~k0", "~k1", "~c0"\) WHERE "deal_id" = "~match"\."~k0"::int8 AND "day" = "~match"\."~k1"::date RETURNING "~match"\."~requested" AS "requested", /u,
    );
    assert.deepEqual(updated.params.slice(1), [
      '{"1","2"}',
      '{"2024-01-01","2024-01-02"}',
      '{"x",NULL}',
    ]);

    const inserted = compileInsertBatch(deals, [
      { score: 1, tags: ["a"] },
      { score: null, tags: [] },
    ]);

    assert.match(
      inserted.text,
      /^INSERT INTO "crm"\."deals" \("score", "tags"\) SELECT "~match"\."~c0"::int4, "~match"\."~c1"::text\[\] FROM unnest\(\$1::text::text\[\], \$2::text::text\[\]\) AS "~match"\("~c0", "~c1"\) RETURNING /u,
    );
    assert.deepEqual(inserted.params, ['{"1",NULL}', String.raw`{"{\"a\"}","{}"}`]);
    assert.throws(
      () => compileInsertBatch(deals, [{ score: 1 }, { title: "x" }]),
      VALIDATION_ERROR,
      "every row writes the same columns",
    );
  });

  test("delete and getMany address records by id", () => {
    const deleted = compileDelete(deals, ["1", "2"]);
    assert.deepEqual(deleted.remove.params, ['{"1","2"}']);
    assert.equal(
      deleted.remove.text,
      `DELETE FROM "crm"."deals" WHERE "id" = ANY($1::text::int8[]) RETURNING "id"::text AS "v0", ("id")::text AS "k0"`,
      "returns the removed rows' keys",
    );
    assert.equal(
      deleted.lockRows.text,
      `SELECT "id"::text AS "v0", ("id")::text AS "k0" FROM "crm"."deals" WHERE "id" = ANY($1::text::int8[]) ORDER BY "id" ASC FOR UPDATE`,
      "locks its rows in key order before deleting any",
    );
    assert.deepEqual(deleted.lockRows.params, ['{"1","2"}']);
    assert.match(
      compileDelete(notes, ['["1","2024-01-01"]']).lockRows.text,
      / ORDER BY "deal_id" ASC, "day" ASC FOR UPDATE$/u,
    );
    assert.equal(
      deleted.plainRemove.text,
      `DELETE FROM "crm"."deals" WHERE "id" = ANY($1::text::int8[])`,
      "no RETURNING: rule-based views refuse it",
    );
    assert.deepEqual(deleted.plainRemove.params, ['{"1","2"}']);
    assert.deepEqual(deleted.check.params, ['{"1","2"}']);
    assert.equal(
      deleted.check.text,
      `SELECT "id"::text AS "v0", ("id")::text AS "k0" FROM "crm"."deals" WHERE "id" = ANY($1::text::int8[])`,
    );
    assert.match(
      compileKeyCheck(deals, ["title"]).text,
      /^SELECT count\(\*\) FILTER \(WHERE "title" IS NULL\)::text AS "nulls",\s+\(count\(\*\) FILTER \(WHERE NOT \("title" IS NULL\)\) - count\(DISTINCT "title"\) FILTER \(WHERE NOT \("title" IS NULL\)\)\)::text AS "duplicates"\s+FROM "crm"\."deals"$/u,
    );
    assert.throws(() => compileKeyCheck(deals, []), VALIDATION_ERROR);
    assert.throws(() => compileKeyCheck(deals, ["nope"]), VALIDATION_ERROR);
    assert.equal(
      compileGetMany(deals, ["1"], ["title"]).text,
      `SELECT "title"::text AS "v0", "id"::text AS "v1", ("id")::text AS "k0" FROM "crm"."deals" WHERE "id" = ANY($1::text::int8[])`,
    );
  });

  test("an update's before-read matches each id to its row and locks the rows, in key order", () => {
    const locked = compileLockMatches(deals, ["01", "2"], ["title"]);
    assert.equal(
      locked.text,
      `SELECT "~match"."~requested" AS "requested", "title"::text AS "v0", "id"::text AS "v1", ("id")::text AS "k0" FROM unnest($1::text::text[], $2::text::text[]) AS "~match"("~requested", "~k0") JOIN "crm"."deals" ON "id" = "~match"."~k0"::int8 ORDER BY "id" ASC FOR NO KEY UPDATE`,
    );
    assert.deepEqual(locked.params, ['{"01","2"}', '{"01","2"}']);
    assert.match(
      compileLockMatches(notes, ['["1","2024-01-01"]'], []).text,
      / ORDER BY "deal_id" ASC, "day" ASC FOR NO KEY UPDATE$/u,
    );
  });

  test("matchIds joins each requested id to its row, one statement for every id", () => {
    const single = compileMatchIds(deals, ["01", "2"], ["title"]);
    assert.equal(
      single.text,
      `SELECT "~match"."~requested" AS "requested", "title"::text AS "v0", "id"::text AS "v1", ("id")::text AS "k0" FROM unnest($1::text::text[], $2::text::text[]) AS "~match"("~requested", "~k0") JOIN "crm"."deals" ON "id" = "~match"."~k0"::int8`,
    );
    assert.deepEqual(single.params, ['{"01","2"}', '{"01","2"}']);
    assert.deepEqual(
      readRow(single.plan, { [REQUESTED_ALIAS]: "01", k0: "1", v0: "Acme", v1: "1" }),
      { id: "1", values: { id: 1, title: "Acme" } },
    );

    const composite = compileMatchIds(notes, ['["01","2024-01-01"]'], []);
    assert.equal(
      composite.text,
      `SELECT "~match"."~requested" AS "requested", "deal_id"::text AS "v0", "day"::text AS "v1", ("deal_id")::text AS "k0", ("day")::text AS "k1" FROM unnest($1::text::text[], $2::text::text[], $3::text::text[]) AS "~match"("~requested", "~k0", "~k1") JOIN "crm"."notes" ON "deal_id" = "~match"."~k0"::int8 AND "day" = "~match"."~k1"::date`,
    );
    assert.deepEqual(composite.params, [
      String.raw`{"[\"01\",\"2024-01-01\"]"}`,
      '{"01"}',
      '{"2024-01-01"}',
    ]);

    assert.throws(() => compileMatchIds(deals, ["abc"], []), VALIDATION_ERROR);
    assert.throws(() => compileMatchIds(notes, ["1"], []), VALIDATION_ERROR);
  });
});
