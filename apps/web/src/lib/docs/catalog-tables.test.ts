import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { SCOPE_INFOS, SCOPES, scopeSchema } from "@repo/contract/access";
import { agentCatalog, excludedOperations } from "@repo/contract/agent-catalog";
import { REFUSAL_REASONS } from "@repo/contract/error-data";
import { PLACE_IDS, PLACES } from "@repo/contract/plugin/places";
import { uiNodeSchema } from "@repo/contract/plugin/ui-spec";
import { procedureNameOf } from "@repo/contract/procedure-path";
import { runInOrder } from "@repo/contract/run-in-order";

import { CATALOG_COMPONENTS } from "./catalog-components.ts";
import {
  agentToolTable,
  excludedTable,
  placesTable,
  renderCatalogPlaceholders,
  scopeTable,
  tableMarkdown,
  uiSpecTable,
} from "./catalog-tables.ts";

const texts = (rows: { text: string }[][], column: number) =>
  rows.map((row) => row[column]?.text ?? "");

const placeholder = (name: string, attributes: Record<string, string> = {}) =>
  `\0${JSON.stringify({ attributes, children: "", name })}\0`;

const DOCS = new URL("../../../content/docs/", import.meta.url);

const docsPages = readdirSync(DOCS)
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => ({ file, source: readFileSync(new URL(file, DOCS), "utf-8") }));

const COMPONENT = /<(?<name>[A-Z]\w*)\b(?<attributes>[^>]*?)\/>/gu;
const ATTRIBUTE = /(?<key>\w+)="(?<value>[^"]*)"/gu;

const usages = docsPages.flatMap(({ file, source }) =>
  [...source.matchAll(COMPONENT)].flatMap((match) => {
    const name = CATALOG_COMPONENTS.find((known) => known === match.groups?.name);

    if (!name) {
      return [];
    }

    const attributes = [...(match.groups?.attributes ?? "").matchAll(ATTRIBUTE)].map(
      (pair) => [pair.groups?.key ?? "", pair.groups?.value ?? ""] as const,
    );

    return [{ attributes: Object.fromEntries(attributes), file, name }];
  }),
);

describe("docs tables from the contract", () => {
  test("the scope table lists every scope once, lowest first, with who grants each", () => {
    const { rows } = scopeTable();
    assert.deepEqual(texts(rows, 0), [...SCOPES]);

    for (const scope of SCOPE_INFOS) {
      const row = rows.find((cells) => cells[0]?.text === scope.id);
      assert.equal(row?.[1]?.text, scope.label);
      assert.equal(row?.[2]?.text, scope.description);
    }

    assert.deepEqual(texts(rows, 3), [
      "Anyone in the workspace, viewers too",
      "Members, admins and owners",
      "Owners and admins",
    ]);
  });

  test("the tool table has every agent tool once, by scope, with the role it needs", () => {
    const table = agentToolTable("tools");
    const tools = agentCatalog();
    assert.deepEqual(texts(table.rows, 0).toSorted(), tools.map((tool) => tool.name).toSorted());
    const order = texts(table.rows, 2).map((scope) => SCOPES.indexOf(scopeSchema.parse(scope)));
    assert.deepEqual(
      order,
      order.toSorted((a, b) => a - b),
      "by scope",
    );

    for (const tool of tools) {
      const row = table.rows.find((cells) => cells[0]?.text === tool.name);
      assert.equal(row?.[1]?.text, tool.summary);
      assert.equal(row?.[2]?.text, tool.access.scope);
    }

    const who = (name: string) => table.rows.find((cells) => cells[0]?.text === name)?.[3]?.text;
    assert.equal(who("records_list"), "Anyone in the workspace, viewers too");
    assert.equal(who("data_sources_disconnect"), "Owners and admins");
    assert.equal(who("workspaces_delete"), "Owners");
  });

  test("the API's table names the same procedures as operations", () => {
    assert.deepEqual(
      texts(agentToolTable("operations").rows, 0).toSorted(),
      agentCatalog()
        .map((tool) => procedureNameOf(tool.path))
        .toSorted(),
    );
  });

  test("the excluded operations come with the reason agents are told", () => {
    const table = excludedTable();
    assert.deepEqual(
      table.rows.map((row) => [row[0]?.text, row[2]?.text]),
      excludedOperations().map((operation) => [
        procedureNameOf(operation.path),
        operation.access.reason,
      ]),
    );
  });

  test("the place table has every place once, in catalog order, with what it shows", () => {
    const { rows } = placesTable();
    assert.deepEqual(texts(rows, 0), [...PLACE_IDS]);

    for (const place of PLACE_IDS) {
      const row = rows.find((cells) => cells[0]?.text === place);
      assert.equal(row?.[1]?.text, PLACES[place].surface);
      assert.equal(row?.[2]?.text, PLACES[place].title);
      assert.equal(row?.[3]?.text, PLACES[place].description);
    }

    const shows = (place: string) => rows.find((cells) => cells[0]?.text === place)?.[4]?.text;
    assert.equal(shows("beside"), "Its first shown section");
    assert.equal(shows("record.tabs"), "Every shown section");
  });

  test("the UI spec table has every catalog node once, in catalog order, with what it shows", () => {
    const { rows } = uiSpecTable();
    const types = uiNodeSchema.options.map((node) => node.shape.type.value);
    assert.deepEqual(texts(rows, 0), types);

    for (const node of uiNodeSchema.options) {
      const row = rows.find((cells) => cells[0]?.text === node.shape.type.value);
      assert.ok(
        node.description !== undefined && node.description !== "",
        `${node.shape.type.value} describes itself`,
      );
      assert.equal(row?.[1]?.text, node.description);
    }

    const props = (type: string) => rows.find((cells) => cells[0]?.text === type)?.[2]?.text;
    assert.equal(props("stack"), "children, direction?, gap?");
    assert.equal(props("button"), "action, label, variant?");
    assert.equal(props("kpi"), "currency?, format?, goodWhen?, label, previous?, trend?, value");
  });

  test("Markdown tables escape pipes, keep each row on one line and mark names as code", () => {
    const markdown = tableMarkdown({
      columns: ["Name", "Note"],
      rows: [[{ code: true, text: "a_tool" }, { text: "one | two\nthree" }]],
    });

    assert.equal(
      markdown,
      ["| Name | Note |", "| --- | --- |", "| `a_tool` | one \\| two three |"].join("\n"),
    );
  });

  test("a page's Markdown gets each table in place of its placeholder", async () => {
    const markdown = await renderCatalogPlaceholders(
      [
        "Intro.",
        placeholder("Scopes"),
        placeholder("AgentTools", { naming: "operations" }),
        placeholder("ExcludedOperations"),
        placeholder("Places"),
        placeholder("UiSpecCatalog"),
        "Outro.",
      ].join("\n\n"),
    );

    assert.ok(!markdown.includes("\0"), "no placeholder is left");
    assert.ok(markdown.startsWith("Intro.\n\n| Scope | Shown as | Allows | Granted by |"));
    assert.match(markdown, /\| `admin` \| Admin \| .* \| Owners and admins \|$/mu);
    assert.match(markdown, /\| `views\.saveForEveryone` \| /u);
    assert.match(markdown, /\| `workspaces\.create` \| /u);
    assert.match(markdown, /\| `beside` \| `shell` \| /u);
    assert.match(markdown, /\| `recordTable` \| .* \| `columns, data, empty\?, open\?` \|$/mu);
    assert.ok(markdown.endsWith("Outro."));
  });

  test("a placeholder with an attribute its component doesn't take stays, for the docs test to catch", async () => {
    await runInOrder(
      [
        placeholder("Scopes", { group: "admin" }),
        placeholder("AgentTools", { nameing: "tools" }),
        placeholder("ExcludedOperations", { naming: "tools" }),
        placeholder("Places", { group: "shell" }),
        placeholder("UiSpecCatalog", { node: "chart" }),
      ],
      async (unknown) => {
        assert.equal(await renderCatalogPlaceholders(unknown), unknown);
      },
    );
  });

  test("the docs use every catalog component, each with attributes it takes", async () => {
    assert.deepEqual(
      [...new Set(usages.map((usage) => usage.name))].toSorted(),
      [...CATALOG_COMPONENTS].toSorted(),
    );

    await runInOrder(usages, async ({ attributes, file, name }) => {
      const markdown = await renderCatalogPlaceholders(placeholder(name, attributes));
      assert.match(markdown, /^\| /u, `${file}: <${name} ${JSON.stringify(attributes)} />`);
    });

    const agents = usages.filter((usage) => usage.file === "agents.mdx");
    assert.deepEqual(
      agents.map((usage) => [usage.name, usage.attributes]),
      [
        ["Scopes", {}],
        ["AgentTools", {}],
        ["ExcludedOperations", {}],
      ],
      "the agents guide shows the scopes, every tool and what agents can't do",
    );
  });
});

describe("docs prose from the contract", () => {
  test("the API page names every refusal reason, and only those", () => {
    const page = docsPages.find(({ file }) => file === "api.mdx")?.source ?? "";
    const paragraph = page.split("\n").find((line) => line.includes("`data.reason`")) ?? "";

    const named = [...paragraph.matchAll(/`(?<reason>[a-z]+(?:-[a-z]+)+)`/gu)].map(
      (match) => match.groups?.reason,
    );

    assert.deepEqual(new Set(named), new Set(REFUSAL_REASONS));
  });
});
