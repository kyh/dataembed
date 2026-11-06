import assert from "node:assert/strict";
import { test } from "node:test";

import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { SETTINGS_SECTIONS } from "@repo/contract/workspace/workspace-paths";

import { buildCommandGroups } from "./command-items";
import type { CommandMenuGroup, CommandSources } from "./command-items";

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

const webSearch: PluginActionInfo = {
  attributeTypes: [],
  description: "Searches the web and summarizes what it finds",
  destructive: false,
  icon: "globe",
  id: "search",
  input: { properties: { query: { type: "string" } }, type: "object" },
  pluginId: "web-search",
  requires: [],
  target: "workspace",
  title: "Web search",
};

const sources = (overrides: Partial<CommandSources> = {}): CommandSources => ({
  actions: [webSearch],
  mayRun: { actions: true, createObject: true },
  objects: [companies, deals],
  query: "",
  results: [],
  settings: SETTINGS_SECTIONS,
  slug: SLUG,
  ...overrides,
});

const headings = (groups: CommandMenuGroup[]) => groups.map((group) => group.heading);
const labels = (groups: CommandMenuGroup[], heading: CommandMenuGroup["heading"]) =>
  groups.find((group) => group.heading === heading)?.items.map((item) => item.label) ?? [];

test("the groups come in order: Records, Go to, Actions, Create", () => {
  const groups = buildCommandGroups(
    sources({
      query: "a",
      results: [{ object: companies, records: [{ id: "c1", label: "Acme Corp" }] }],
    }),
  );
  assert.deepEqual(headings(groups), ["Records", "Go to", "Actions", "Create"]);

  const blank = buildCommandGroups(sources());
  assert.deepEqual(headings(blank), ["Go to", "Actions", "Create"]);
  assert.deepEqual(labels(blank, "Go to"), [
    "Home",
    "Companies",
    "Deals",
    ...SETTINGS_SECTIONS.map((section) => section.label),
  ]);
  assert.deepEqual(labels(blank, "Actions"), ["Web search"]);
  assert.deepEqual(labels(blank, "Create"), ["New object"]);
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
    "Create",
  ]);
  assert.deepEqual(headings(buildCommandGroups(sources({ query: "   ", results }))), [
    "Go to",
    "Actions",
    "Create",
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

test("actions appear only when the viewer may run them, New object only when they may create", () => {
  const groups = buildCommandGroups(sources({ mayRun: { actions: false, createObject: false } }));
  assert.deepEqual(headings(groups), ["Go to"]);
  assert.deepEqual(headings(buildCommandGroups(sources({ actions: [] }))), ["Go to", "Create"]);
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
  assert.deepEqual(labels(buildCommandGroups(sources({ query: "create" })), "Create"), [
    "New object",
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
      ...SETTINGS_SECTIONS.map((section) => `/${SLUG}/settings/${section.section}`),
    ],
  );
});

test("picking an action runs it, and New object opens its dialog", () => {
  const groups = buildCommandGroups(sources());
  const action = groups.find((group) => group.heading === "Actions")?.items[0];
  assert.deepEqual(action?.run, { action: webSearch, kind: "runAction" });
  const create = groups.find((group) => group.heading === "Create")?.items[0];
  assert.deepEqual(create?.run, { kind: "createObject" });

  const ids = groups.flatMap((group) => group.items.map((item) => item.id));
  assert.equal(new Set(ids).size, ids.length);
});
