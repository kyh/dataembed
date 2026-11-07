import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  agentCatalog,
  inputSchemaOf,
  procedureAt,
  SUBJECT_FIELDS,
  WRITE_ONLY_MASK,
} from "@repo/contract/agent-catalog";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { approvalGroups, describeToolCall, proposedRecords } from "./tool-display";
import type { ApprovalValue } from "./tool-display";

const shownAs = (text: string) => ({ kind: "text", text });
const shownNone = (text: string) => ({ kind: "none", text });

/** The rows of a call that writes no record. */
const rowsOf = (input: JsonValue) => {
  const [group] = approvalGroups(input);
  assert.ok(group, "the input has rows");
  return group.fields;
};

/** Every text a value shows, however deep. */
const shownTexts = (value: ApprovalValue): string[] => {
  switch (value.kind) {
    case "fields": {
      return value.fields.flatMap((field) => [field.label, ...shownTexts(field.value)]);
    }
    case "list": {
      return value.items.flatMap(shownTexts);
    }
    default: {
      return [value.text];
    }
  }
};

describe("describeToolCall", () => {
  test("a call reads as its tool's summary and what it acts on, in each state", () => {
    assert.deepEqual(describeToolCall("records_list", { object: "companies" }), {
      approval: "List records: companies",
      denied: "Not done: List records: companies",
      destructive: false,
      done: "List records: companies",
      failed: "Failed: List records: companies",
      icon: "read",
      input: { object: "companies" },
      running: "List records: companies…",
    });
    assert.equal(
      describeToolCall("workspace_remove_member", { email: "ada@acme.com" }).approval,
      "Remove a member: ada@acme.com",
    );
    assert.equal(
      describeToolCall("records_delete", { object: "people", recordIds: ["1", "2", "3"] }).approval,
      "Delete records: people · 3 records",
    );
    assert.equal(
      describeToolCall("plugins_run_action", {
        actionId: "find-records",
        pluginId: "web-search",
        target: { object: "companies" },
      }).approval,
      "Run a plugin action: web-search · find-records · companies",
    );
    assert.equal(
      describeToolCall("plugins_set_enabled", { enabled: false, pluginId: "ai-enrich" }).approval,
      "Enable or disable a plugin: ai-enrich · off",
    );
    // Keys, apps and views are named as the person sees them, not by an id.
    assert.equal(
      describeToolCall("api_keys_revoke", { key: "Zapier sync" }).approval,
      "Revoke an API key: Zapier sync",
    );
    assert.equal(
      describeToolCall("connected_apps_revoke", { app: "Claude" }).approval,
      "Disconnect an app: Claude",
    );
    assert.equal(
      describeToolCall("views_delete", { object: "companies", view: "Big deals" }).approval,
      "Delete a view: companies · Big deals",
    );
  });

  test("a layout call names the page, who it is for and how much it changes", () => {
    const update = describeToolCall("layouts_update", {
      audience: "everyone",
      object: "companies",
      ops: [
        { id: "core-record/related", op: "hide" },
        { after: "core-record/fields", id: "core-record/activity", op: "move" },
      ],
      revision: 0,
      surface: "record",
    });
    assert.equal(
      update.approval,
      "Change a page layout: record · companies · everyone · 2 changes",
    );
    assert.equal(update.icon, "add");
    assert.equal(update.destructive, false);
    const read = describeToolCall("layouts_get", { surface: "shell" });
    assert.equal(read.done, "Get a page layout: shell");
    assert.equal(read.icon, "read");
    assert.equal(
      describeToolCall("layouts_restore", { audience: "me", revision: 3, surface: "home", to: 1 })
        .approval,
      "Restore a page layout: home · me",
    );
  });

  test("destructive tools ask with caution, and only they", () => {
    for (const tool of agentCatalog()) {
      const display = describeToolCall(tool.name, {});
      assert.equal(
        display.destructive,
        tool.access.kind === "write" && tool.access.destructive === true,
        tool.name,
      );
    }
    assert.equal(describeToolCall("records_delete", {}).destructive, true);
    assert.equal(describeToolCall("workspace_remove_member", {}).destructive, true);
    assert.equal(describeToolCall("records_create", {}).destructive, false);
    assert.equal(describeToolCall("workspace_members", {}).destructive, false);
  });

  test("every write can name its subject: its input has a field the title tells", () => {
    const told = new Set<string>([
      ...SUBJECT_FIELDS,
      "objects",
      "ops",
      "records",
      "recordIds",
      "updates",
      "tables",
      "target",
      "views",
    ]);
    for (const tool of agentCatalog()) {
      if (tool.access.kind !== "write") {
        continue;
      }
      const fields = Object.keys(inputSchemaOf(procedureAt(tool.path)).shape);
      if (fields.length === 0) {
        // workspace_leave: it acts on the caller alone.
        assert.equal(tool.name, "workspace_leave");
        continue;
      }
      assert.ok(
        fields.some((field) => told.has(field)),
        `${tool.name} (${fields.join(", ")}) has no subject the card can show`,
      );
    }
  });

  test("secrets show as dots in the input, and never in the title", () => {
    const display = describeToolCall("data_sources_create", {
      connection: {
        database: "crm",
        host: "db.example.com",
        kind: "postgres",
        password: "hunter2",
        username: "crm",
      },
      name: "Production",
    });
    assert.equal(display.approval, "Connect a data source: Production");
    assert.deepEqual(display.input, {
      connection: {
        database: "crm",
        host: "db.example.com",
        kind: "postgres",
        password: WRITE_ONLY_MASK,
        username: "crm",
      },
      name: "Production",
    });
    const secrets = describeToolCall("plugins_set_secrets", {
      pluginId: "web-search",
      secrets: { exaApiKey: "sk-live", parallelApiKey: null },
    });
    assert.deepEqual(secrets.input, {
      pluginId: "web-search",
      secrets: { exaApiKey: WRITE_ONLY_MASK, parallelApiKey: null },
    });
    for (const display2 of [display, secrets]) {
      for (const text of [display2.approval, display2.running, display2.done, display2.failed]) {
        assert.doesNotMatch(text, /hunter2|sk-live/u);
      }
    }
    assert.deepEqual(
      describeToolCall("ai_set_api_key", {
        apiKey: "sk-ant",
        model: "claude",
        provider: "anthropic",
      }).input,
      { apiKey: WRITE_ONLY_MASK, model: "claude", provider: "anthropic" },
    );
  });

  test("survives input that is still streaming or malformed", () => {
    assert.equal(describeToolCall("records_list").running, "List records…");
    assert.equal(describeToolCall("records_list", '{"obj').running, "List records…");
    assert.equal(describeToolCall("records_list", { object: 42 }).running, "List records…");
  });

  test("falls back to the humanized tool name for tools it doesn't know", () => {
    const display = describeToolCall("load_skill", null);
    assert.equal(display.running, "Running Load skill");
    assert.equal(display.approval, "Allow Load skill?");
    assert.equal(display.icon, "tool");
  });
});

describe("proposedRecords", () => {
  test("shows the values of every record a write would save, record by record", () => {
    assert.deepEqual(
      proposedRecords({
        object: "companies",
        records: [{ values: { name: "Acme" } }, { values: { domain: "b.example", name: "B" } }],
      }),
      [
        { heading: "Record 1 of 2", values: { name: "Acme" } },
        { heading: "Record 2 of 2", values: { domain: "b.example", name: "B" } },
      ],
    );
    assert.deepEqual(
      proposedRecords({ object: "companies", records: [{ values: { name: "Acme" } }] }),
      [{ heading: null, values: { name: "Acme" } }],
    );
    assert.deepEqual(
      proposedRecords({
        object: "deals",
        updates: [
          { recordId: "7", values: { stage: "won" } },
          { recordId: "8", values: { stage: null } },
        ],
      }),
      [
        { heading: "7", values: { stage: "won" } },
        { heading: "8", values: { stage: null } },
      ],
    );
    assert.deepEqual(
      proposedRecords({ object: "deals", recordId: "7", values: { stage: "won" } }),
      [{ heading: null, values: { stage: "won" } }],
    );
  });

  test("other input proposes no record values", () => {
    assert.equal(proposedRecords({ email: "ada@acme.com" }), null);
    assert.equal(proposedRecords({ object: "deals", recordIds: ["7"] }), null);
    assert.equal(proposedRecords(), null);
  });
});

describe("approvalGroups", () => {
  test("a write's input is a row per field, each by a label and in the call's order", () => {
    const input = Object.fromEntries([
      ["object", "companies"],
      ["view", "All companies"],
      ["name", "Every company"],
    ]);
    assert.deepEqual(approvalGroups(input), [
      {
        fields: [
          { key: "object", label: "Object", value: shownAs("companies") },
          { key: "view", label: "View", value: shownAs("All companies") },
          { key: "name", label: "Name", value: shownAs("Every company") },
        ],
        heading: null,
      },
    ]);
  });

  test("labels read as words, with initialisms in capitals", () => {
    const labels = {
      accessMode: "Access mode",
      apiKey: "API key",
      ca: "CA",
      domain_name: "Domain name",
      exaApiKey: "Exa API key",
      expiresInDays: "Expires in days",
      imageUrl: "Image URL",
      pluginId: "Plugin ID",
      recordIds: "Record IDs",
      sslMode: "SSL mode",
    };
    assert.deepEqual(
      rowsOf(Object.fromEntries(Object.keys(labels).map((key) => [key, "x"]))).map(
        (row) => row.label,
      ),
      Object.values(labels),
    );
  });

  test("a value that says nothing still has a row that says so", () => {
    assert.deepEqual(
      rowsOf({ a: null, b: "", c: "  ", d: [], e: {}, f: false, g: true, h: 0 }).map(
        (row) => row.value,
      ),
      [
        shownNone("(clear)"),
        shownNone("(blank)"),
        shownNone("(blank)"),
        shownNone("(none)"),
        shownNone("(none)"),
        shownAs("No"),
        shownAs("Yes"),
        shownAs("0"),
      ],
    );
  });

  test("nested values keep their shape", () => {
    assert.deepEqual(
      rowsOf({
        config: { filter: { join: "and" }, sorts: [{ attribute: "stage", direction: "asc" }] },
        scopes: ["records:read", "schema:read"],
      }),
      [
        {
          key: "config",
          label: "Config",
          value: {
            fields: [
              {
                key: "filter",
                label: "Filter",
                value: {
                  fields: [{ key: "join", label: "Join", value: shownAs("and") }],
                  kind: "fields",
                },
              },
              {
                key: "sorts",
                label: "Sorts",
                value: {
                  items: [
                    {
                      fields: [
                        { key: "attribute", label: "Attribute", value: shownAs("stage") },
                        { key: "direction", label: "Direction", value: shownAs("asc") },
                      ],
                      kind: "fields",
                    },
                  ],
                  kind: "list",
                },
              },
            ],
            kind: "fields",
          },
        },
        {
          key: "scopes",
          label: "Scopes",
          value: { items: [shownAs("records:read"), shownAs("schema:read")], kind: "list" },
        },
      ],
    );
  });

  test("nothing is cut: a long value stays whole, its lines and all", () => {
    const message = `first line\n\n${"a long note ".repeat(1000)}\nlast line`;
    assert.deepEqual(rowsOf({ message }), [
      { key: "message", label: "Message", value: shownAs(message) },
    ]);
    const recordIds = Array.from({ length: 200 }, (_, index) => `record-${index}`);
    assert.deepEqual(shownTexts({ fields: rowsOf({ recordIds }), kind: "fields" }), [
      "Record IDs",
      ...recordIds,
    ]);
  });

  test("two keys that read alike stay two rows, told apart by key", () => {
    assert.deepEqual(
      rowsOf({ firstName: "Ada", first_name: "Grace" }).map((row) => [row.key, row.label]),
      [
        ["firstName", "First name"],
        ["first_name", "First name"],
      ],
    );
  });

  test("every secret of every tool stays masked, however deep it sits", () => {
    const secret = "sk-live-do-not-show";
    const withSecret = (path: string): JsonValue => {
      const [field = "", ...rest] = path.split(".");
      return { [field]: rest.length > 0 ? withSecret(rest.join(".")) : secret };
    };
    const tools = agentCatalog().filter((tool) => tool.writeOnly.length > 0);
    assert.ok(tools.length > 0);
    for (const tool of tools) {
      for (const path of tool.writeOnly) {
        const shown = approvalGroups(describeToolCall(tool.name, withSecret(path)).input).flatMap(
          (group) => shownTexts({ fields: group.fields, kind: "fields" }),
        );
        assert.ok(shown.includes(WRITE_ONLY_MASK), `${tool.name}: ${path}`);
        assert.ok(!shown.some((value) => value.includes(secret)), `${tool.name}: ${path}`);
      }
    }
  });

  test("a map of secrets is masked value by value, and a clear stays a clear", () => {
    const { input } = describeToolCall("plugins_set_secrets", {
      pluginId: "web-search",
      secrets: { exaApiKey: "sk-live", parallelApiKey: null },
    });
    assert.deepEqual(rowsOf(input ?? null), [
      { key: "pluginId", label: "Plugin ID", value: shownAs("web-search") },
      {
        key: "secrets",
        label: "Secrets",
        value: {
          fields: [
            { key: "exaApiKey", label: "Exa API key", value: shownAs(WRITE_ONLY_MASK) },
            { key: "parallelApiKey", label: "Parallel API key", value: shownNone("(clear)") },
          ],
          kind: "fields",
        },
      },
    ]);
  });

  test("a record write lists its records, each value by a label", () => {
    assert.deepEqual(
      approvalGroups({
        object: "deals",
        updates: [
          { recordId: "7", values: { deal_stage: "won", tags: ["a", "b"] } },
          { recordId: "8", values: { deal_stage: null } },
        ],
      }),
      [
        {
          fields: [
            { key: "deal_stage", label: "Deal stage", value: shownAs("won") },
            {
              key: "tags",
              label: "Tags",
              value: { items: [shownAs("a"), shownAs("b")], kind: "list" },
            },
          ],
          heading: "7",
        },
        {
          fields: [{ key: "deal_stage", label: "Deal stage", value: shownNone("(clear)") }],
          heading: "8",
        },
      ],
    );
  });

  test("a record among others can be empty; a write with no values at all shows nothing", () => {
    assert.deepEqual(
      approvalGroups({ object: "deals", records: [{ values: { name: "A" } }, { values: {} }] }).map(
        (group) => [group.heading, group.fields.length],
      ),
      [
        ["Record 1 of 2", 1],
        ["Record 2 of 2", 0],
      ],
    );
    assert.deepEqual(approvalGroups({ object: "deals", recordId: "7", values: {} }), []);
  });

  test("input that isn't an object still shows; no input shows nothing", () => {
    assert.deepEqual(approvalGroups("go"), [
      { fields: [{ key: "input", label: "Input", value: shownAs("go") }], heading: null },
    ]);
    assert.deepEqual(approvalGroups({}), []);
    assert.deepEqual(approvalGroups(), []);
  });
});
