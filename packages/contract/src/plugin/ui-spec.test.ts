import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { accessAt } from "../index.ts";
import type { JsonObject } from "../value/value-schema.ts";
import type { FrameCallAccess } from "./frame-bridge.ts";
import type { SpecFilterValue } from "./spec-filters.ts";
import { UI_SPEC_FIXTURE } from "./ui-spec.fixture.ts";
import type { PageParams, UiNode, UiNodeType } from "./ui-spec.ts";
import {
  bindingKeysOf,
  childNodesOf,
  defaultFilterValuesOf,
  objectsNamedIn,
  resolveInput,
  resolveInputOrMissing,
  UI_SPEC_LIMITS,
  uiNodeSchema,
  uiSpecSchema,
  validateUiSpec,
  valueAt,
} from "./ui-spec.ts";

const ACCESS = new Map<string, FrameCallAccess>([
  ["records.list", { callers: "agents", kind: "read" }],
  ["records.aggregate", { callers: "agents", kind: "read" }],
  ["records.get", { callers: "agents", kind: "read" }],
  ["sql.query", { callers: "agents", kind: "read" }],
  ["objects.get", { callers: "agents", kind: "read" }],
  ["apiKeys.list", { callers: "people", kind: "read" }],
  ["records.update", { callers: "agents", kind: "write" }],
  ["records.delete", { callers: "agents", irreversible: true, kind: "write" }],
]);

const fakeAccessAt = (path: readonly string[]) => ACCESS.get(path.join("."));

const parsed = (spec: JsonObject) => uiSpecSchema.parse(spec);

const issuesOf = (spec: JsonObject) => {
  const result = uiSpecSchema.safeParse(spec);

  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

const specOf = (nodes: JsonObject[], data: JsonObject = {}) =>
  ({
    data,
    root: { children: nodes, type: "stack" },
  }) satisfies JsonObject;

const openDeals = { input: { object: "deals" }, procedure: "records.list" };

const listOf = (data: string) => ({ data, type: "recordList" }) satisfies JsonObject;

const barsOf = (data: string) =>
  ({
    category: "stage",
    data,
    series: [{ column: "measure1" }],
    type: "bars",
  }) satisfies JsonObject;

const fieldsOf = (data: string) => ({ data, type: "recordFields" }) satisfies JsonObject;

const buttonOf = (call: string, input?: JsonObject) => {
  const action: JsonObject = input ? { call, input } : { call };

  return { action, label: "Go", type: "button" } satisfies JsonObject;
};

const diagnosticsOf = (spec: JsonObject) =>
  validateUiSpec(parsed(spec), fakeAccessAt, "record.tabs");

const linkTo = (to: JsonObject) => specOf([{ label: "Out", to, type: "link" }]);

const bound = (procedure: string) =>
  diagnosticsOf(specOf([{ text: { $data: "d" }, type: "text" }], { d: { procedure } }));

const pressed = (call: string) => diagnosticsOf(specOf([buttonOf(call)]));
const fixture = uiSpecSchema.parse(UI_SPEC_FIXTURE);

const typesIn: (node: UiNode) => UiNodeType[] = (node) => [
  node.type,
  ...childNodesOf(node).flatMap((child) => typesIn(child.node)),
];

const sqlOf = (params: JsonObject[]) => ({
  d: { input: { dataSource: "s", params, sql: "SELECT 1 AS n" }, procedure: "sql.query" },
});

const withRefs = (params: JsonObject[]) =>
  diagnosticsOf(
    specOf(
      [
        { default: "30d", name: "period", type: "periodFilter" },
        {
          label: "Stage",
          name: "stage",
          options: [{ label: "Won", value: "won" }],
          type: "selectFilter",
        },
        { data: "d", label: "owner", type: "leaderboard", value: "n" },
      ],
      sqlOf(params),
    ),
  ).map(({ message }) => message);

describe("the fixture", () => {
  test("holds every node of the catalog", () => {
    const catalog = uiNodeSchema.options.map((option) => option.shape.type.value);
    assert.deepEqual(new Set(typesIn(UI_SPEC_FIXTURE.root)), new Set(catalog));
  });

  test("is valid on a record page against the contract's own access", () => {
    assert.deepEqual(validateUiSpec(fixture, accessAt, "record.tabs"), []);
  });

  test("needs a record page: elsewhere its $context refs have nothing to stand for", () => {
    assert.deepEqual(
      validateUiSpec(fixture, accessAt, "home").map(({ path }) => path),
      [
        "data.dealsByStage.input.filter.conditions[0].value",
        "data.openDeals.input.filter.conditions[0].value",
        "data.thisDeal.input.recordId",
        "root.children[6].children[3].action.input.object",
        "root.children[6].children[3].action.input.records[0].recordId",
      ],
    );
  });

  test("converts to JSON Schema, for the agents that write specs", () => {
    assert.doesNotThrow(() => z.toJSONSchema(uiSpecSchema));
  });
});

describe("the spec's shape", () => {
  test("an unknown node, a stray prop or a missing one is refused", () => {
    assert.notDeepEqual(issuesOf(specOf([{ type: "chart" }])), []);
    assert.notDeepEqual(
      issuesOf(specOf([{ data: "x", label: "Deals", type: "aggregateStat" }])),
      [],
    );
    assert.notDeepEqual(issuesOf(specOf([{ onClick: "alert(1)", text: "Hi", type: "text" }])), []);
    assert.notDeepEqual(issuesOf(specOf([{ type: "heading" }])), []);
    assert.notDeepEqual(issuesOf({ root: { children: [], type: "stack" } }), []);
  });

  test("a link's only URL is a literal https one", () => {
    assert.deepEqual(issuesOf(linkTo({ href: "https://example.com/a?b=c" })), []);

    for (const href of [
      "http://example.com",
      // oxlint-disable-next-line no-script-url -- the URL a link must refuse
      "javascript:alert(1)",
      "data:text/html,hi",
      "//example.com",
      "/acme-k3x9q0/objects/deals",
    ]) {
      assert.notDeepEqual(issuesOf(linkTo({ href })), [], href);
    }

    assert.notDeepEqual(issuesOf(linkTo({ href: { $data: "url" } })), []);
    assert.notDeepEqual(
      issuesOf(linkTo({ object: "deals", recordId: { $context: "recordId" } })),
      [],
    );
  });

  test("a value is shown only where a node takes a $data ref", () => {
    const ref = { $data: "openDeals", path: "total.count" };
    assert.deepEqual(issuesOf(specOf([{ text: ref, type: "text" }], { openDeals })), []);
    assert.notDeepEqual(issuesOf(specOf([{ label: ref, type: "kpi", value: 1 }])), []);
    assert.notDeepEqual(
      issuesOf(specOf([{ text: { $data: "a", path: "x[0]" }, type: "text" }])),
      [],
    );
    assert.notDeepEqual(issuesOf(specOf([{ text: { $expr: "1 + 1" }, type: "text" }])), []);
  });

  test("caps nodes, nesting, bindings and size", () => {
    const text = { text: "x", type: "text" };

    const many = Array.from({ length: 4 }, () => ({
      children: Array.from({ length: 50 }, () => text),
      type: "stack",
    }));

    assert.deepEqual(issuesOf(specOf(many)), [`At most ${UI_SPEC_LIMITS.nodes} nodes`]);

    let deep: JsonObject = text;

    for (let level = 0; level < UI_SPEC_LIMITS.depth; level += 1) {
      deep = { children: [deep], type: "stack" };
    }

    assert.deepEqual(issuesOf({ root: deep }), [
      `root${".children[0]".repeat(UI_SPEC_LIMITS.depth)} is nested deeper than 8 levels`,
    ]);

    const bindings = Object.fromEntries(
      Array.from({ length: UI_SPEC_LIMITS.bindings + 1 }, (_, index) => [`b${index}`, openDeals]),
    );

    assert.deepEqual(issuesOf(specOf([text], bindings)), ["At most 20 bindings"]);

    const long = { text: "x".repeat(500), type: "text" };

    const big = Array.from({ length: 3 }, () => ({
      children: Array.from({ length: 50 }, () => long),
      type: "stack",
    }));

    assert.deepEqual(issuesOf(specOf(big)), ["At most 64 KB as JSON"]);
  });
});

describe("validateUiSpec", () => {
  test("a binding reads the workspace, through an agent's tool", () => {
    assert.deepEqual(bound("objects.get"), []);
    assert.deepEqual(bound("records.update"), [
      {
        message: "records.update writes: a binding only reads (records.list, objects.get)",
        path: "data.d.procedure",
      },
    ]);
    assert.deepEqual(bound("apiKeys.list"), [
      { message: "apiKeys.list is for people only, in the app", path: "data.d.procedure" },
    ]);
  });

  test("a button writes, through an agent's tool that can be undone", () => {
    assert.deepEqual(pressed("records.update"), []);
    assert.deepEqual(pressed("records.delete"), [
      {
        message: "records.delete can't be undone, so a panel may not call it",
        path: "root.children[0].action.call",
      },
    ]);
    assert.deepEqual(pressed("records.list"), [
      {
        message: "records.list only reads: a button makes a write",
        path: "root.children[0].action.call",
      },
    ]);
  });

  test("every $data ref names a binding, and every binding is shown", () => {
    assert.deepEqual(diagnosticsOf(specOf([{ text: { $data: "missing" }, type: "text" }])), [
      { message: "No binding missing in data", path: "root.children[0].text" },
    ]);
    assert.deepEqual(
      diagnosticsOf(specOf([listOf("openDeals")], { openDeals, unused: openDeals })),
      [{ message: "No node shows unused: show it or drop it", path: "data.unused" }],
    );
  });

  test("a record list or table shows a records.list binding that names its object", () => {
    const object = { input: { object: "deals" }, procedure: "objects.get" };
    assert.deepEqual(diagnosticsOf(specOf([listOf("object")], { object })), [
      { message: "object must be a records.list binding", path: "root.children[0].data" },
    ]);
    const nameless = { input: { limit: 5 }, procedure: "records.list" };
    assert.deepEqual(diagnosticsOf(specOf([listOf("nameless")], { nameless })), [
      {
        message: 'nameless names its object (a slug, or { "$context": "object" })',
        path: "data.nameless.input.object",
      },
    ]);
    const contextual = { input: { object: { $context: "object" } }, procedure: "records.list" };
    assert.deepEqual(diagnosticsOf(specOf([listOf("contextual")], { contextual })), []);
  });

  test("a rows node reads an aggregate, a list or a query, which names its object", () => {
    const byStage = {
      input: { groupBy: [{ field: "stage" }], object: "deals" },
      procedure: "records.aggregate",
    };

    assert.deepEqual(diagnosticsOf(specOf([barsOf("byStage")], { byStage })), []);
    assert.deepEqual(diagnosticsOf(specOf([barsOf("openDeals")], { openDeals })), []);
    const deal = { input: { object: "deals", recordId: "42" }, procedure: "records.get" };
    const [refused] = diagnosticsOf(specOf([barsOf("deal")], { deal }));
    assert.match(refused?.message ?? "", /^deal must be a rows binding/u);
    const nameless = { input: {}, procedure: "records.aggregate" };
    assert.deepEqual(diagnosticsOf(specOf([barsOf("nameless")], { nameless })), [
      {
        message: 'nameless names its object (a slug, or { "$context": "object" })',
        path: "data.nameless.input.object",
      },
    ]);
  });

  test("record fields show a records.get binding that names its object", () => {
    assert.deepEqual(diagnosticsOf(specOf([fieldsOf("openDeals")], { openDeals })), [
      { message: "openDeals must be a records.get binding", path: "root.children[0].data" },
    ]);

    const deal = {
      input: { object: { $context: "object" }, recordId: { $context: "recordId" } },
      procedure: "records.get",
    };

    assert.deepEqual(diagnosticsOf(specOf([fieldsOf("deal")], { deal })), []);
  });

  test("a split's nodes are checked where they sit, in its aside or beside it", () => {
    const missing = { text: { $data: "missing" }, type: "text" } satisfies JsonObject;
    const split = { aside: [missing], children: [missing], type: "split" } satisfies JsonObject;

    assert.deepEqual(diagnosticsOf(specOf([split], {})), [
      { message: "No binding missing in data", path: "root.children[0].aside[0].text" },
      { message: "No binding missing in data", path: "root.children[0].children[0].text" },
    ]);
  });

  test("a tab's node is checked where it sits, under the tab", () => {
    const tabs = {
      tabs: [
        { content: { text: { $data: "missing" }, type: "text" }, label: "One" },
        { content: listOf("openDeals"), label: "Two" },
      ],
      type: "tabs",
    } satisfies JsonObject;

    assert.deepEqual(diagnosticsOf(specOf([tabs], { openDeals })), [
      { message: "No binding missing in data", path: "root.children[0].tabs[0].content.text" },
    ]);

    assert.notDeepEqual(
      issuesOf(specOf([{ tabs: [{ content: listOf("openDeals"), label: "Only" }], type: "tabs" }])),
      [],
    );
  });

  test("a card's title and a progress bar's value and max take $data refs", () => {
    const card = {
      children: [{ max: { $data: "b" }, label: "Done", type: "progress", value: { $data: "a" } }],
      title: { $data: "c" },
      type: "card",
    } satisfies JsonObject;

    assert.deepEqual(
      diagnosticsOf(specOf([card])).map(({ path }) => path),
      [
        "root.children[0].title",
        "root.children[0].children[0].value",
        "root.children[0].children[0].max",
      ],
    );
  });

  test("an input never names the workspace, and uses $ only for a context ref", () => {
    const values = {
      owner: { $context: "viewer" },
      stage: { $data: "x" },
      tier: ["a", { $eval: "b" }],
    };

    const input = {
      object: "deals",
      records: [{ recordId: "1", values }],
      workspace: "other-k3x9q0",
    };

    assert.deepEqual(
      diagnosticsOf(specOf([buttonOf("records.update", input)])).map(({ path }) => path),
      [
        "root.children[0].action.input.workspace",
        "root.children[0].action.input.records[0].values.owner.$context",
        "root.children[0].action.input.records[0].values.stage.$data",
        "root.children[0].action.input.records[0].values.tier[1].$eval",
      ],
    );
  });
});

describe("resolveInput", () => {
  const context = { object: "companies", recordId: "7" };

  test("puts the panel's record and object where the input refers to them, at any depth", () => {
    assert.deepEqual(resolveInput(UI_SPEC_FIXTURE.data.openDeals.input, context), {
      filter: { conditions: [{ field: "company", operator: "eq", value: "7" }] },
      limit: 5,
      object: "deals",
    });
    assert.deepEqual(resolveInput({ ids: [{ $context: "recordId" }], keep: { a: 1 } }, context), {
      ids: ["7"],
      keep: { a: 1 },
    });
  });

  test("is null off a record page, when the input refers to one", () => {
    assert.equal(resolveInput({ recordId: { $context: "recordId" } }, null), null);
    assert.deepEqual(resolveInput({ object: "deals" }, null), { object: "deals" });
  });
});

describe("valueAt", () => {
  const answer = { records: [{ id: "42" }], total: { count: 3, exact: true } };

  test("follows object keys and array indices", () => {
    assert.equal(valueAt(answer, "total.count"), 3);
    assert.equal(valueAt(answer, "records.0.id"), "42");
    assert.deepEqual(valueAt(answer), answer);
  });

  test("is undefined where nothing is, own keys only", () => {
    assert.equal(valueAt(answer, "records.1.id"), undefined);
    assert.equal(valueAt(answer, "records.first"), undefined);
    assert.equal(valueAt(answer, "total.count.value"), undefined);
    assert.equal(valueAt(answer, "constructor"), undefined);
    assert.equal(valueAt(answer, "total.toString"), undefined);
  });
});

const COMPANY_PARAM = { company: { description: "A company's id" } };

const PAGES = new Map<string, { params: PageParams }>([
  ["pipeline", { params: {} }],
  ["account", { params: COMPANY_PARAM }],
  ["deal", { params: { deal: { description: "A deal" }, tab: { description: "A tab" } } }],
]);

const pageParamsOf = (params: JsonObject) =>
  z.record(z.string(), z.object({ description: z.string() })).parse(params);

const onPage = (spec: JsonObject, params: JsonObject = COMPANY_PARAM) =>
  validateUiSpec(parsed(spec), fakeAccessAt, { page: { params: pageParamsOf(params) } }, PAGES);

const dealsOfCompany = (value: JsonObject) => ({
  input: { filter: { conditions: [{ field: "company", operator: "eq", value }] }, object: "deals" },
  procedure: "records.list",
});

const openedOn = (value: JsonObject) =>
  onPage(specOf([{ ...listOf("d"), open: value }], { d: openDeals })).map(({ message }) => message);

describe("a page's spec", () => {
  test("reads its params with $param, and only those it declares", () => {
    assert.deepEqual(
      onPage(specOf([listOf("d")], { d: dealsOfCompany({ $param: "company" }) })),
      [],
    );

    assert.deepEqual(
      onPage(specOf([listOf("d")], { d: dealsOfCompany({ $param: "owner" }) })).map(
        ({ message }) => message,
      ),
      ["The page has no param owner: declare it in its params"],
    );
  });

  test("a panel has no $param, and a page no $context", () => {
    assert.deepEqual(
      diagnosticsOf(specOf([listOf("d")], { d: dealsOfCompany({ $param: "company" }) })).map(
        ({ message }) => message,
      ),
      ["Only a page has a $param"],
    );

    assert.deepEqual(
      onPage(specOf([listOf("d")], { d: dealsOfCompany({ $context: "recordId" }) })).map(
        ({ message }) => message,
      ),
      ["Only a record page's panel has a $context"],
    );
  });

  test("a link to a page gives the params it needs, and none it lacks", () => {
    assert.deepEqual(onPage(linkTo({ page: "pipeline" })), []);
    assert.deepEqual(
      onPage(linkTo({ page: "account", params: { company: { $param: "company" } } })),
      [],
    );

    assert.deepEqual(
      onPage(linkTo({ page: "account", params: { owner: "7" } })).map(({ message, path }) => [
        path,
        message,
      ]),
      [
        ["root.children[0].to.params.owner", "Page account has no param owner"],
        ["root.children[0].to.params", "Page account needs its param company"],
      ],
    );
  });

  test("a link to a page not built yet says what it shows, for the copilot to build", () => {
    assert.match(
      onPage(linkTo({ page: "forecast" }))[0]?.message ?? "",
      /No page forecast in this plugin/u,
    );
    assert.deepEqual(onPage(linkTo({ build: "Open deals by close month", page: "forecast" })), []);
  });

  test("a record list opens each record on a page, its id in a param that page declares", () => {
    assert.deepEqual(openedOn({ page: "account", param: "company" }), []);
    assert.deepEqual(openedOn({ page: "account", param: "deal" }), [
      "Page account has no param deal",
    ]);
    assert.deepEqual(openedOn({ page: "deal", param: "deal" }), [
      "Page deal needs tab too, and a record gives only deal: make tab optional",
    ]);
    assert.match(openedOn({ page: "forecast", param: "deal" })[0] ?? "", /No page forecast/u);
    assert.deepEqual(openedOn({ build: "One deal", page: "forecast", param: "deal" }), []);
  });

  test("resolveInput fills params from the URL, and is null without one it reads", () => {
    assert.deepEqual(resolveInput({ recordId: { $param: "company" } }, null, { company: "7" }), {
      recordId: "7",
    });
    assert.equal(resolveInput({ recordId: { $param: "company" } }, null, {}), null);
  });
});

describe("filters", () => {
  const today = "2026-03-15";

  const values = new Map<string, SpecFilterValue>([
    ["period", { compare: true, kind: "period", range: "7d" }],
    ["stage", { kind: "select", value: null }],
    ["owner", { kind: "select", value: "Sam" }],
  ]);

  const filters = { today, values };

  test("a period's dates and a choice's value go into the input", () => {
    assert.deepEqual(
      resolveInput(
        {
          filter: {
            conditions: [
              {
                field: "close_date",
                operator: "isBetween",
                value: [
                  { $filter: "period", at: "start" },
                  { $filter: "period", at: "end" },
                ],
              },
              { field: "owner", operator: "eq", value: { $filter: "owner" } },
            ],
          },
          object: "deals",
        },
        null,
        {},
        filters,
      ),
      {
        filter: {
          conditions: [
            { field: "close_date", operator: "isBetween", value: ["2026-03-09", today] },
            { field: "owner", operator: "eq", value: "Sam" },
          ],
        },
        object: "deals",
      },
    );
  });

  test("nothing chosen leaves out the condition holding it, or is a null SQL param", () => {
    assert.deepEqual(
      resolveInput(
        {
          filter: {
            conditions: [
              { field: "stage", operator: "inArray", value: { $filter: "stage" } },
              { field: "owner", operator: "eq", value: { $filter: "owner" } },
            ],
          },
        },
        null,
        {},
        filters,
      ),
      { filter: { conditions: [{ field: "owner", operator: "eq", value: "Sam" }] } },
    );
    assert.deepEqual(
      resolveInput(
        { params: [{ $filter: "stage" }, { $filter: "owner" }], sql: "…" },
        null,
        {},
        filters,
      ),
      { params: [null, "Sam"], sql: "…" },
    );
  });

  test("the period before is off while comparing is", () => {
    const off = new Map(values).set("period", { compare: false, kind: "period", range: "7d" });

    assert.deepEqual(
      resolveInputOrMissing(
        { params: [{ $filter: "period", at: "previousEnd" }] },
        null,
        {},
        {
          today,
          values: off,
        },
      ),
      { ok: false, reason: "off" },
    );
  });

  test("a filter that picks several can't be a SQL param", () => {
    const messages = diagnosticsOf(
      specOf(
        [
          {
            label: "Stage",
            multiple: true,
            name: "stages",
            options: [{ label: "Won", value: "won" }],
            type: "selectFilter",
          },
          { data: "d", label: "owner", type: "leaderboard", value: "n" },
        ],
        sqlOf([{ $filter: "stages" }]),
      ),
    ).map(({ message }) => message);

    assert.deepEqual(messages, [
      "stages picks several, which a SQL param can't hold: make it single, or filter a record read with it",
    ]);
  });

  test("a write waits for a pick instead of clearing a value", () => {
    assert.deepEqual(
      resolveInputOrMissing(
        { records: [{ values: { stage: { $filter: "stage" } } }] },
        null,
        {},
        filters,
        "write",
      ),
      { filter: "stage", ok: false, reason: "unchosen" },
    );
  });

  test("a spec starts from its filters' defaults", () => {
    const spec = parsed(
      specOf([
        { default: "30d", name: "period", type: "periodFilter" },
        {
          default: ["won"],
          label: "Stage",
          multiple: true,
          name: "stage",
          options: [{ label: "Won", value: "won" }],
          type: "selectFilter",
        },
      ]),
    );

    assert.deepEqual(
      defaultFilterValuesOf(spec),
      new Map<string, SpecFilterValue>([
        ["period", { compare: true, kind: "period", range: "30d" }],
        ["stage", { kind: "select", value: ["won"] }],
      ]),
    );
  });

  test("a ref names a filter of the spec, a period with its date and a choice without", () => {
    assert.deepEqual(withRefs([{ $filter: "period", at: "start" }, { $filter: "stage" }]), []);
    assert.deepEqual(withRefs([{ $filter: "nope" }]), [
      "No filter nope: add a periodFilter or selectFilter named so",
    ]);
    assert.deepEqual(withRefs([{ $filter: "period" }]), [
      "period is a period: say which date with at (start, end, previousStart, previousEnd)",
    ]);
    assert.deepEqual(withRefs([{ $filter: "stage", at: "start" }]), [
      "stage is a choice, not a period: drop at",
    ]);
  });

  test("two filters of one name, and defaults the filter doesn't offer, are refused", () => {
    assert.deepEqual(
      diagnosticsOf(
        specOf([
          { default: "30d", name: "period", presets: ["7d"], type: "periodFilter" },
          {
            default: "lost",
            label: "Stage",
            name: "period",
            options: [{ label: "Won", value: "won" }],
            type: "selectFilter",
          },
        ]),
      ).map(({ message }) => message),
      [
        "Another filter is named period: name each one apart",
        "30d isn't among its presets",
        "No option lost to start with",
      ],
    );
  });
});

describe("rows nodes", () => {
  test("read rows: SQL, an aggregate or a list, never a single record", () => {
    const leaderboard = { data: "d", label: "owner", type: "leaderboard", value: "n" };
    const sqlRead = { input: { dataSource: "s", sql: "SELECT 1" }, procedure: "sql.query" };

    assert.deepEqual(diagnosticsOf(specOf([leaderboard], { d: sqlRead })), []);
    assert.deepEqual(diagnosticsOf(specOf([leaderboard], { d: openDeals })), []);
    assert.deepEqual(
      diagnosticsOf(
        specOf([leaderboard], {
          d: { input: { object: "deals", recordId: "1" }, procedure: "records.get" },
        }),
      ).map(({ message }) => message),
      ["d must be a rows binding: sql.query, savedQueries.run, records.aggregate, records.list"],
    );
  });

  test("a kpi's trend and a time series' period before are bindings it shows", () => {
    const sqlRead = { input: { dataSource: "s", sql: "SELECT 1" }, procedure: "sql.query" };

    assert.deepEqual(
      diagnosticsOf(
        specOf(
          [
            { label: "N", trend: { data: "t", x: "m", y: "n" }, type: "kpi", value: 1 },
            {
              data: "t",
              previous: { column: "n", data: "p" },
              series: [{ column: "n" }],
              type: "timeSeries",
              x: "m",
            },
          ],
          { p: sqlRead, t: sqlRead },
        ),
      ),
      [],
    );
  });
});

const readingOf = (object: string) => ({ input: { object }, procedure: "records.list" });

test("a stored spec's objects are those its data names, once each; none where it names none", () => {
  assert.deepEqual(
    objectsNamedIn({
      data: {
        late: readingOf("launches"),
        sites: readingOf("sites"),
        sql: { input: { query: "select 1" }, procedure: "sql.query" },
        won: readingOf("launches"),
      },
      root: {},
    }),
    ["launches", "sites"],
  );
  assert.deepEqual(objectsNamedIn({ root: {} }), []);
  assert.deepEqual(objectsNamedIn(null), []);
});

describe("bindingKeysOf", () => {
  test("names the bindings a node reads itself, once each", () => {
    assert.deepEqual(
      bindingKeysOf({
        label: "Won",
        previous: { $data: "wonBefore", path: "rows.0.value" },
        trend: { data: "won", x: "month", y: "value" },
        type: "kpi",
        value: { $data: "won", path: "rows.0.value" },
      }),
      ["won", "wonBefore"],
    );
    assert.deepEqual(
      bindingKeysOf({ children: [{ text: "Hi", type: "text" }], type: "stack" }),
      [],
    );
  });
});
