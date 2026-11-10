import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";

import type { JsonObject } from "../crm/value-schema";
import { accessAt } from "../index";
import type { FrameCallAccess } from "./frame-bridge";
import type { UiNode, UiNodeType, UiSpec } from "./ui-spec";
import {
  actionProblem,
  bindingProblem,
  resolveInput,
  UI_SPEC_LIMITS,
  uiNodeSchema,
  uiSpecSchema,
  validateUiSpec,
  valueAt,
} from "./ui-spec";
import { UI_SPEC_FIXTURE } from "./ui-spec.fixture";

const ACCESS = new Map<string, FrameCallAccess>([
  ["records.list", { callers: "agents", kind: "read" }],
  ["records.aggregate", { callers: "agents", kind: "read" }],
  ["objects.get", { callers: "agents", kind: "read" }],
  ["apiKeys.list", { callers: "people", kind: "read" }],
  ["dataSources.testConnection", { callers: "agents", kind: "read", openWorld: true }],
  ["records.update", { callers: "agents", kind: "write" }],
  ["records.delete", { callers: "agents", irreversible: true, kind: "write" }],
  ["apiKeys.create", { callers: "people", kind: "write" }],
  ["plugins.reset", { callers: "agents", invalidates: ["plugins", "layouts"], kind: "write" }],
  ["plugins.runAction", { callers: "agents", kind: "write", openWorld: true, scope: "write" }],
  ["views.create", { callers: "agents", kind: "write", scope: "admin" }],
  ["workspace.invitations", { callers: "agents", kind: "read", scope: "admin" }],
]);
const fakeAccessAt = (path: readonly string[]) => ACCESS.get(path.join("."));

const parsed = (spec: JsonObject): UiSpec => uiSpecSchema.parse(spec);
const issuesOf = (spec: JsonObject) => {
  const result = uiSpecSchema.safeParse(spec);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

/** A stack of `nodes`, reading `data`. */
const specOf = (nodes: JsonObject[], data: JsonObject = {}): JsonObject => ({
  data,
  root: { children: nodes, type: "stack" },
});

const openDeals = { input: { object: "deals" }, procedure: "records.list" };
const listOf = (data: string): JsonObject => ({ data, type: "recordList" });
const chartOf = (data: string): JsonObject => ({ data, type: "chart" });
const statOf = (data: string): JsonObject => ({ data, label: "Deals", type: "aggregateStat" });
const buttonOf = (call: string, input?: JsonObject): JsonObject => ({
  action: input ? { call, input } : { call },
  label: "Go",
  type: "button",
});

const diagnosticsOf = (spec: JsonObject) =>
  validateUiSpec(parsed(spec), fakeAccessAt, "record.tabs");
const linkTo = (to: JsonObject) => specOf([{ label: "Out", to, type: "link" }]);
const bound = (procedure: string) =>
  diagnosticsOf(specOf([{ text: { $data: "d" }, type: "text" }], { d: { procedure } }));
const pressed = (call: string) => diagnosticsOf(specOf([buttonOf(call)]));
const fixture = uiSpecSchema.parse(UI_SPEC_FIXTURE);

const typesIn = (node: UiNode): UiNodeType[] => [
  node.type,
  ...(node.type === "stack" || node.type === "grid" ? node.children.flatMap(typesIn) : []),
];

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
      validateUiSpec(fixture, accessAt, "home.main").map(({ path }) => path),
      [
        "data.dealsByStage.input.filter.conditions[0].value",
        "data.openDeals.input.filter.conditions[0].value",
        "root.children[6].children[3].action.input.object",
        "root.children[6].children[3].action.input.recordId",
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
    assert.notDeepEqual(issuesOf(specOf([{ label: ref, type: "stat", value: 1 }])), []);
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
    assert.deepEqual(bound("records.nope"), [
      { message: "records.nope isn't a procedure", path: "data.d.procedure" },
    ]);
    assert.deepEqual(bound("dataSources.testConnection"), [
      {
        message:
          "dataSources.testConnection reaches outside the workspace, so a panel may not call it",
        path: "data.d.procedure",
      },
    ]);
    assert.deepEqual(bound("workspace.invitations"), [
      {
        message: "workspace.invitations is for owners and admins, so a panel may not call it",
        path: "data.d.procedure",
      },
    ]);
    assert.notEqual(bindingProblem("dataSources.testConnection", accessAt), null);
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
    assert.deepEqual(pressed("apiKeys.create"), [
      {
        message: "apiKeys.create is for people only, in the app",
        path: "root.children[0].action.call",
      },
    ]);
    assert.deepEqual(pressed("plugins.reset"), [
      {
        message: "plugins.reset changes plugins, so a panel may not call it",
        path: "root.children[0].action.call",
      },
    ]);
  });

  test("a button calls only what a frame may: nothing for admins, nothing outside", () => {
    assert.deepEqual(pressed("views.create"), [
      {
        message: "views.create is for owners and admins, so a panel may not call it",
        path: "root.children[0].action.call",
      },
    ]);
    assert.deepEqual(pressed("plugins.runAction"), [
      {
        message: "plugins.runAction reaches outside the workspace, so a panel may not call it",
        path: "root.children[0].action.call",
      },
    ]);
    for (const name of ["views.saveForEveryone", "plugins.runAction", "activity.undo"]) {
      assert.notEqual(actionProblem(name, accessAt), null, name);
    }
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

  test("a chart or aggregate stat shows a records.aggregate binding; a stat's doesn't group", () => {
    assert.deepEqual(diagnosticsOf(specOf([chartOf("openDeals")], { openDeals })), [
      { message: "openDeals must be a records.aggregate binding", path: "root.children[0].data" },
    ]);
    const byStage = {
      input: { groupBy: [{ attributeId: "stage" }], object: "deals" },
      procedure: "records.aggregate",
    };
    assert.deepEqual(diagnosticsOf(specOf([chartOf("byStage")], { byStage })), []);
    assert.deepEqual(diagnosticsOf(specOf([statOf("byStage")], { byStage })), [
      {
        message: "byStage shows one number: drop its groupBy",
        path: "data.byStage.input.groupBy",
      },
    ]);
    const total = { input: { groupBy: [], object: "deals" }, procedure: "records.aggregate" };
    assert.deepEqual(diagnosticsOf(specOf([statOf("total")], { total })), []);
    const nameless = { input: {}, procedure: "records.aggregate" };
    assert.deepEqual(diagnosticsOf(specOf([statOf("nameless")], { nameless })), [
      {
        message: 'nameless names its object (a slug, or { "$context": "object" })',
        path: "data.nameless.input.object",
      },
    ]);
  });

  test("an input never names the workspace, and uses $ only for a context ref", () => {
    const input = {
      object: "deals",
      values: { owner: { $context: "viewer" }, stage: { $data: "x" }, tier: ["a", { $eval: "b" }] },
      workspace: "other-k3x9q0",
    };
    assert.deepEqual(
      diagnosticsOf(specOf([buttonOf("records.update", input)])).map(({ path }) => path),
      [
        "root.children[0].action.input.workspace",
        "root.children[0].action.input.values.owner.$context",
        "root.children[0].action.input.values.stage.$data",
        "root.children[0].action.input.values.tier[1].$eval",
      ],
    );
  });
});

describe("resolveInput", () => {
  const context = { object: "companies", recordId: "7" };

  test("puts the panel's record and object where the input refers to them, at any depth", () => {
    assert.deepEqual(resolveInput(UI_SPEC_FIXTURE.data.openDeals.input, context), {
      filter: { conditions: [{ attributeId: "company", operator: "eq", value: "7" }] },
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
  const answer = { rows: [{ id: "42" }], total: { count: 3, exact: true } };

  test("follows object keys and array indices", () => {
    assert.equal(valueAt(answer, "total.count"), 3);
    assert.equal(valueAt(answer, "rows.0.id"), "42");
    assert.deepEqual(valueAt(answer), answer);
  });

  test("is undefined where nothing is, own keys only", () => {
    assert.equal(valueAt(answer, "rows.1.id"), undefined);
    assert.equal(valueAt(answer, "rows.first"), undefined);
    assert.equal(valueAt(answer, "total.count.value"), undefined);
    assert.equal(valueAt(answer, "constructor"), undefined);
    assert.equal(valueAt(answer, "total.toString"), undefined);
  });
});
