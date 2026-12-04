import assert from "node:assert/strict";
import { test } from "node:test";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import { SETTINGS_SECTIONS } from "@repo/contract/workspace/workspace-paths";

import { buildCommandGroups } from "./command-items.ts";
import type { CommandMenuGroup, CommandSources } from "./command-items.ts";

const SLUG = "acme-k3x9q0";

const companies = {
  icon: "building-2",
  id: "11111111-1111-4111-8111-111111111111",
  labelPlural: "Companies",
  labelSingular: "Company",
  slug: "companies",
};

const deals = {
  icon: "handshake",
  id: "22222222-2222-4222-8222-222222222222",
  labelPlural: "Deals",
  labelSingular: "Deal",
  slug: "deals",
};

const webSearch: PluginActionSummary = {
  description: "Searches the web and summarizes what it finds",
  icon: "globe",
  id: "search",
  input: { properties: { query: { type: "string" } }, type: "object" },
  pluginId: "web-search",
  requires: [],
  target: "workspace",
  title: "Web search",
};

const sources = (overrides: Partial<CommandSources> = {}) =>
  ({
    actions: [webSearch],
    mayCopyTables: false,
    mayQuery: true,
    mayRunActions: true,
    objects: [companies, deals],
    pages: [],
    query: "",
    results: [],
    settings: SETTINGS_SECTIONS,
    shortcutsHint: "?",
    slug: SLUG,
    ...overrides,
  }) satisfies CommandSources;

const headings = (groups: CommandMenuGroup[]) => groups.map((group) => group.heading);

const labels = (groups: CommandMenuGroup[], heading: CommandMenuGroup["heading"]) =>
  groups.find((group) => group.heading === heading)?.items.map((item) => item.label) ?? [];

test("the groups come in order: Records, Go to, Actions, Help", () => {
  const groups = buildCommandGroups(
    sources({
      query: "a",
      results: [{ object: companies, records: [{ id: "c1", label: "Acme Corp" }] }],
    }),
  );

  assert.deepEqual(headings(groups), ["Records", "Go to", "Actions", "Help"]);

  const blank = buildCommandGroups(sources());
  assert.deepEqual(headings(blank), ["Go to", "Actions", "Help"]);
  assert.deepEqual(labels(blank, "Go to"), [
    "Home",
    "Companies",
    "Deals",
    "SQL console",
    "Schema diagram",
    ...SETTINGS_SECTIONS.map((section) => section.label),
  ]);
  assert.deepEqual(labels(blank, "Actions"), ["Web search"]);
  assert.deepEqual(labels(blank, "Help"), ["Keyboard shortcuts"]);
});

test("copying tables is offered to those who may, and opens the data sources with its dialog", () => {
  const offered = buildCommandGroups(sources({ mayCopyTables: true, query: "migrate" }));
  const [copy] = offered.find((group) => group.heading === "Actions")?.items ?? [];
  assert.deepEqual(copy?.run, { href: `/${SLUG}/settings/data-sources?copy`, kind: "navigate" });
  assert.deepEqual(labels(buildCommandGroups(sources({ mayCopyTables: true })), "Actions"), [
    "Copy tables to another data source",
    "Web search",
  ]);
  assert.deepEqual(labels(buildCommandGroups(sources()), "Actions"), ["Web search"]);
});

test("records show only for a non-blank query, an object's at a time", () => {
  const results = [
    { object: companies, records: [{ id: "c1", label: "Globex" }] },
    {
      object: deals,
      records: [
        { id: "d1", label: "Globex pilot" },
        { id: "d2", label: "Globex renewal" },
      ],
    },
  ];

  assert.deepEqual(headings(buildCommandGroups(sources({ query: "", results }))), [
    "Go to",
    "Actions",
    "Help",
  ]);
  assert.deepEqual(headings(buildCommandGroups(sources({ query: "   ", results }))), [
    "Go to",
    "Actions",
    "Help",
  ]);

  const [records] = buildCommandGroups(sources({ query: "globex", results }));
  assert.equal(records?.heading, "Records");
  assert.deepEqual(
    records.items.map((item) => [item.label, item.hint, item.icon]),
    [
      ["Globex", "Company", "building-2"],
      ["Globex pilot", "Deal", "handshake"],
      ["Globex renewal", "Deal", "handshake"],
    ],
  );
});

test("actions appear only when the viewer may run them", () => {
  const groups = buildCommandGroups(sources({ mayRunActions: false }));
  assert.deepEqual(headings(groups), ["Go to", "Help"]);
  assert.deepEqual(headings(buildCommandGroups(sources({ actions: [] }))), ["Go to", "Help"]);
});

test("Keyboard shortcuts opens their list, and shows the key that does", () => {
  const [help] = buildCommandGroups(sources({ query: "shortcuts" }));
  assert.equal(help?.heading, "Help");
  assert.deepEqual(
    help.items.map((item) => [item.label, item.hint, item.run]),
    [["Keyboard shortcuts", "?", { kind: "showShortcuts" }]],
  );
  assert.deepEqual(labels(buildCommandGroups(sources({ query: "hotkeys" })), "Help"), [
    "Keyboard shortcuts",
  ]);
});

test("the SQL console shows only when the viewer may query", () => {
  assert.ok(labels(buildCommandGroups(sources()), "Go to").includes("SQL console"));
  assert.ok(
    !labels(buildCommandGroups(sources({ mayQuery: false })), "Go to").includes("SQL console"),
  );
  assert.deepEqual(labels(buildCommandGroups(sources({ query: "sql" })), "Go to"), ["SQL console"]);
});

test("the schema diagram is found by what it draws, for any member", () => {
  for (const query of ["schema", "foreign keys", "erd"]) {
    const [found] = buildCommandGroups(sources({ mayQuery: false, query }));
    assert.deepEqual(
      found?.items.map((item) => [item.label, item.run]),
      [["Schema diagram", { href: `/${SLUG}/schema`, kind: "navigate" }]],
      query,
    );
  }
});

test("the query narrows every group but Records, by every word it has", () => {
  const results = [{ object: companies, records: [{ id: "c1", label: "Initech" }] }];
  const settings = buildCommandGroups(sources({ query: "SETTINGS", results }));
  assert.deepEqual(labels(settings, "Records"), ["Initech"]);
  assert.deepEqual(
    labels(settings, "Go to"),
    SETTINGS_SECTIONS.map((section) => section.label),
  );
  assert.deepEqual(headings(settings), ["Records", "Go to"]);

  assert.deepEqual(labels(buildCommandGroups(sources({ query: "deal" })), "Go to"), ["Deals"]);
  assert.deepEqual(labels(buildCommandGroups(sources({ query: "data sources" })), "Go to"), [
    "Data sources",
  ]);
  assert.deepEqual(labels(buildCommandGroups(sources({ query: "web" })), "Actions"), [
    "Web search",
  ]);
  assert.deepEqual(buildCommandGroups(sources({ query: "nothing like it" })), []);
});

test("every href carries the workspace's slug", () => {
  const groups = buildCommandGroups(
    sources({
      query: "o",
      results: [{ object: companies, records: [{ id: '{"a":1}', label: "Composite" }] }],
    }),
  );

  const hrefs = groups.flatMap((group) =>
    group.items.flatMap((item) => (item.run.kind === "navigate" ? [item.run.href] : [])),
  );

  assert.ok(hrefs.length > 0);

  for (const href of hrefs) {
    assert.ok(href.startsWith(`/${SLUG}`), href);
  }

  assert.ok(hrefs.includes(`/${SLUG}/objects/companies/${encodeURIComponent('{"a":1}')}`));

  const blank = buildCommandGroups(sources());
  const goTo = blank.find((group) => group.heading === "Go to")?.items ?? [];
  assert.deepEqual(
    goTo.map((item) => (item.run.kind === "navigate" ? item.run.href : null)),
    [
      `/${SLUG}`,
      `/${SLUG}/objects/companies`,
      `/${SLUG}/objects/deals`,
      `/${SLUG}/sql`,
      `/${SLUG}/schema`,
      ...SETTINGS_SECTIONS.map((section) => `/${SLUG}/settings/${section.section}`),
    ],
  );
});

test("picking an action runs it", () => {
  const groups = buildCommandGroups(sources());
  const action = groups.find((group) => group.heading === "Actions")?.items[0];
  assert.deepEqual(action?.run, { action: webSearch, kind: "runAction" });

  const ids = groups.flatMap((group) => group.items.map((item) => item.id));
  assert.equal(new Set(ids).size, ids.length);
});

test("Go to lists the plugins' pages, narrowed by what is typed", () => {
  const pages = [
    { icon: "layout-template", id: "pipeline", pluginId: "ws-sales", title: "Pipeline review" },
  ];

  const item = buildCommandGroups(sources({ pages, query: "pipeline" }))
    .find((group) => group.heading === "Go to")
    ?.items.find((candidate) => candidate.id === "page:ws-sales/pipeline");

  assert.deepEqual(item?.run, { href: `/${SLUG}/pages/ws-sales/pipeline`, kind: "navigate" });
  assert.equal(item?.hint, "Page");
  assert.deepEqual(labels(buildCommandGroups(sources({ pages, query: "deals" })), "Go to"), [
    "Deals",
  ]);
});
