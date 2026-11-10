import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  agentCatalog,
  ownInputOf,
  procedureAt,
  SUBJECT_FIELDS,
  WRITE_ONLY_MASK,
} from "@repo/contract/agent-catalog";

import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { approvalGroups, describeToolCall, heldOutcome, proposedRecords } from "./tool-display";
import type { ApprovalValue } from "./tool-display";

const shownAs = (text: string) => ({ kind: "text", text });
const shownNone = (text: string) => ({ kind: "none", text });

/** The rows of a call that writes no record; a tool the catalog doesn't know by default. */
const rowsOf = (input: JsonValue, toolName = "some_tool") => {
  const [group] = approvalGroups(toolName, input);
  assert.ok(group, "the input has rows");
  return group.fields;
};

/** A composite key near the 1000 characters a record id may run to. */
const longId = (line: number) =>
  JSON.stringify(["2026-11-07", "warehouse-".repeat(96), `line-${line}`]);

/** Labels and values, as a person reads them, of a value with fields. */
const shownFields = (value: ApprovalValue | undefined) => {
  assert.equal(value?.kind, "fields");
  return value.fields.map((field) => [field.label, field.value]);
};

/** The rows of each group, as label and value, under each group's heading. */
const groupsOf = (toolName: string, input: JsonValue) =>
  approvalGroups(toolName, input).map((group) => [
    group.heading,
    group.fields.map((field) => [field.label, field.value]),
  ]);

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

  test("a layout call names the page and how much it changes", () => {
    const update = describeToolCall("layouts_update", {
      object: "companies",
      ops: [
        { id: "core-record/related", op: "hide" },
        { after: "core-record/fields", id: "core-record/activity", op: "move" },
      ],
      surface: "record",
    });
    assert.equal(update.approval, "Change a page layout: record · companies · 2 changes");
    assert.equal(update.icon, "add");
    assert.equal(update.destructive, false);
    const read = describeToolCall("layouts_get", { surface: "shell" });
    assert.equal(read.done, "Get a page layout: shell");
    assert.equal(read.icon, "read");
    assert.equal(
      describeToolCall("layouts_save_for_everyone", { promote: true, surface: "home" }).approval,
      "Save a page layout for everyone: home",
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
      "activityIds",
      "objects",
      "ops",
      "records",
      "recordIds",
      "updates",
      "tables",
      "manifest",
      "target",
      "views",
    ]);
    for (const tool of agentCatalog()) {
      if (tool.access.kind !== "write") {
        continue;
      }
      const fields = Object.keys(ownInputOf(procedureAt(tool.path)).shape);
      if (fields.length === 0) {
        // workspace_leave acts on the caller alone, data_sources_create_sample on the workspace.
        assert.ok(["data_sources_create_sample", "workspace_leave"].includes(tool.name), tool.name);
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
    for (const text of [display.approval, display.running, display.done, display.failed]) {
      assert.doesNotMatch(text, /hunter2/u);
    }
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
        { heading: "Record 1 of 2", recordId: "7", values: { stage: "won" } },
        { heading: "Record 2 of 2", recordId: "8", values: { stage: null } },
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
    assert.deepEqual(approvalGroups("views_update", input), [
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
      apiKeyId: "API key ID",
      ca: "CA",
      domain_name: "Domain name",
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
        scopes: ["read", "write"],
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
          value: { items: [shownAs("read"), shownAs("write")], kind: "list" },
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

  test("initialisms are words, never the start of one, whatever its alphabet", () => {
    const labels = ["Idée", "Caña", "Urlé", "Apiño", "Sslé", "Éid", "Ide\u0301e", "Id\u0301"];
    assert.deepEqual(
      rowsOf(Object.fromEntries(labels.map((label) => [label, "x"]))).map((row) => row.label),
      labels,
    );
    assert.deepEqual(
      rowsOf({ ca_id: "x", id: "x", url_ids: "x" }).map((row) => row.label),
      ["CA ID", "ID", "URL IDs"],
    );
  });

  test("keys that would read alike keep their spelling, so a person tells them apart", () => {
    assert.deepEqual(
      rowsOf({ firstName: "Ada", first_name: "Grace", last_name: "Lovelace" }).map(
        (row) => row.label,
      ),
      ["firstName", "first_name", "Last name"],
    );
    assert.deepEqual(groupsOf("records_create", { records: [{ values: { "A b": 1, a_b: 2 } }] }), [
      [
        null,
        [
          ["A b", shownAs("1")],
          ["a_b", shownAs("2")],
        ],
      ],
    ]);
    assert.deepEqual(
      groupsOf("records_update_many", { updates: [{ recordId: "7", values: { record_id: "x" } }] }),
      [
        [
          null,
          [
            ["recordId", shownAs("7")],
            ["record_id", shownAs("x")],
          ],
        ],
      ],
    );
  });

  test("a value's own keys are data: spelled as written, told apart, however deep", () => {
    const meta = {
      firstName: "Ada",
      first_name: "Grace",
      nested: { userId: 1, user_id: 2 },
      people: [{ api_key: "a" }],
    };
    const [, values] = groupsOf("records_update", {
      object: "deals",
      recordId: "7",
      values: { meta },
    });
    assert.deepEqual(values, [
      null,
      [
        [
          "Meta",
          {
            fields: [
              { key: "firstName", label: "firstName", value: shownAs("Ada") },
              { key: "first_name", label: "first_name", value: shownAs("Grace") },
              {
                key: "nested",
                label: "nested",
                value: {
                  fields: [
                    { key: "userId", label: "userId", value: shownAs("1") },
                    { key: "user_id", label: "user_id", value: shownAs("2") },
                  ],
                  kind: "fields",
                },
              },
              {
                key: "people",
                label: "people",
                value: {
                  items: [
                    {
                      fields: [{ key: "api_key", label: "api_key", value: shownAs("a") }],
                      kind: "fields",
                    },
                  ],
                  kind: "list",
                },
              },
            ],
            kind: "fields",
          },
        ],
      ],
    ]);
  });

  test("any tool's free-form JSON keeps its keys and nulls; the fields around it read as words", () => {
    const data = { gone: null, max_results: 5 };
    const asWritten = [
      ["gone", shownNone("(null)")],
      ["max_results", shownAs("5")],
    ];
    for (const [toolName, field, label] of [
      ["plugins_run_action", "input", "Input"],
      ["plugins_update_settings", "settings", "Settings"],
      ["views_update", "options", "Options"],
    ]) {
      const rows = rowsOf({ pluginId: "web-search", [field ?? ""]: data }, toolName);
      assert.deepEqual(
        rows.map((row) => row.label),
        ["Plugin ID", label],
        toolName,
      );
      assert.deepEqual(shownFields(rows[1]?.value), asWritten, toolName);
    }
    const [config] = rowsOf(
      {
        config: { options: [{ color_name: "red" }], plugin: data },
      },
      "attributes_update",
    );
    assert.deepEqual(shownFields(config?.value), [
      [
        "Options",
        {
          items: [
            {
              fields: [{ key: "color_name", label: "Color name", value: shownAs("red") }],
              kind: "fields",
            },
          ],
          kind: "list",
        },
      ],
      [
        "Plugin",
        {
          fields: [
            { key: "gone", label: "gone", value: shownNone("(null)") },
            { key: "max_results", label: "max_results", value: shownAs("5") },
          ],
          kind: "fields",
        },
      ],
    ]);
  });

  test("a null clears a field or an attribute; in a value it is stored as a null", () => {
    assert.deepEqual(rowsOf({ description: null }, "views_update"), [
      { key: "description", label: "Description", value: shownNone("(clear)") },
    ]);
    const [, values] = groupsOf("records_update", {
      object: "deals",
      recordId: "7",
      values: { meta: { gone: null, list: [null, "kept"] }, stage: null },
    });
    assert.deepEqual(values, [
      null,
      [
        [
          "Meta",
          {
            fields: [
              { key: "gone", label: "gone", value: shownNone("(null)") },
              {
                key: "list",
                label: "list",
                value: { items: [shownNone("(null)"), shownAs("kept")], kind: "list" },
              },
            ],
            kind: "fields",
          },
        ],
        ["Stage", shownNone("(clear)")],
      ],
    ]);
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
        const shown = approvalGroups(
          tool.name,
          describeToolCall(tool.name, withSecret(path)).input,
        ).flatMap((group) => shownTexts({ fields: group.fields, kind: "fields" }));
        assert.ok(shown.includes(WRITE_ONLY_MASK), `${tool.name}: ${path}`);
        assert.ok(!shown.some((value) => value.includes(secret)), `${tool.name}: ${path}`);
      }
    }
  });

  test("a record write lists its records, each value by a label, under what they go to", () => {
    assert.deepEqual(
      approvalGroups("records_update_many", {
        object: "deals",
        updates: [
          { recordId: "7", values: { deal_stage: "won", tags: ["a", "b"] } },
          { recordId: "8", values: { deal_stage: null } },
        ],
      }),
      [
        { fields: [{ key: "object", label: "Object", value: shownAs("deals") }], heading: null },
        {
          fields: [
            { key: "recordId", label: "Record ID", value: shownAs("7") },
            { key: "deal_stage", label: "Deal stage", value: shownAs("won") },
            {
              key: "tags",
              label: "Tags",
              value: { items: [shownAs("a"), shownAs("b")], kind: "list" },
            },
          ],
          heading: "Record 1 of 2",
        },
        {
          fields: [
            { key: "recordId", label: "Record ID", value: shownAs("8") },
            { key: "deal_stage", label: "Deal stage", value: shownNone("(clear)") },
          ],
          heading: "Record 2 of 2",
        },
      ],
    );
    assert.deepEqual(
      groupsOf("records_create", { object: "deals", records: [{ values: { name: "A" } }] }),
      [
        [null, [["Object", shownAs("deals")]]],
        [null, [["Name", shownAs("A")]]],
      ],
    );
  });

  test("an update names its record whole, at any length: a composite key can run to 1000", () => {
    assert.ok(longId(7).length > 960);
    const shown = (recordId: string) =>
      groupsOf("records_update", { object: "deals", recordId, values: { name: "A" } });
    assert.deepEqual(shown(longId(7)), [
      [
        null,
        [
          ["Object", shownAs("deals")],
          ["Record ID", shownAs(longId(7))],
        ],
      ],
      [null, [["Name", shownAs("A")]]],
    ]);
    assert.notDeepEqual(shown(longId(7)), shown(longId(8)));
    assert.deepEqual(
      groupsOf("records_update_many", {
        object: "deals",
        updates: [{ recordId: longId(7), values: {} }],
      }),
      [
        [null, [["Object", shownAs("deals")]]],
        [
          null,
          [
            ["Record ID", shownAs(longId(7))],
            ["Values", shownNone("(none)")],
          ],
        ],
      ],
    );
  });

  test("a write's input fields all show, values or none", () => {
    assert.deepEqual(groupsOf("records_update", { object: "deals", recordId: "7", values: {} }), [
      [
        null,
        [
          ["Object", shownAs("deals")],
          ["Record ID", shownAs("7")],
        ],
      ],
      [null, [["Values", shownNone("(none)")]]],
    ]);
    assert.deepEqual(
      groupsOf("records_create", {
        object: "deals",
        records: [{ values: { name: "A" } }, { values: {} }],
      }),
      [
        [null, [["Object", shownAs("deals")]]],
        ["Record 1 of 2", [["Name", shownAs("A")]]],
        ["Record 2 of 2", [["Values", shownNone("(none)")]]],
      ],
    );
  });

  test("no field of any tool's input goes unshown", () => {
    for (const tool of agentCatalog()) {
      const fields = Object.keys(ownInputOf(procedureAt(tool.path)).shape);
      const input = Object.fromEntries(fields.map((field) => [field, `sent as ${field}`]));
      const shown = new Set(
        approvalGroups(tool.name, input).flatMap((group) =>
          shownTexts({ fields: group.fields, kind: "fields" }),
        ),
      );
      for (const field of fields) {
        assert.ok(shown.has(`sent as ${field}`), `${tool.name}: ${field}`);
      }
    }
  });

  test("input that isn't an object still shows; no input shows nothing", () => {
    assert.deepEqual(approvalGroups("some_tool", "go"), [
      { fields: [{ key: "input", label: "Input", value: shownAs("go") }], heading: null },
    ]);
    assert.deepEqual(approvalGroups("some_tool", {}), []);
    assert.deepEqual(approvalGroups("some_tool"), []);
  });
});

describe("heldOutcome", () => {
  const asked: Omit<Extract<Approval, { status: "expired" }>, "expiresAt" | "status"> = {
    agentSessionId: "s1",
    createdAt: "2026-11-09T10:00:00Z",
    id: "a1",
    input: { name: "Renamed" },
    procedure: "workspace.rename",
    requester: { kind: "agent", label: "Copilot via Rae" },
    summary: "Rename the workspace",
  };
  const decided = { decidedAt: "2026-11-09T10:05:00Z", decidedByName: "Ada" };
  const waiting = `It can't be undone, so it waits for an owner or admin to approve it in ${AI_SETTINGS_LOCATION}.`;
  const blocked = "You can't approve this change. Only a workspace owner can do this.";

  test("a held call's row follows its approval, saying what became of it", () => {
    const cases: [Approval, ReturnType<typeof heldOutcome>][] = [
      [
        {
          ...asked,
          decide: { approve: { ok: true }, reject: { ok: true } },
          expiresAt: "2026-11-10T10:00:00Z",
          status: "pending",
        },
        { note: waiting, status: "pending" },
      ],
      [
        {
          ...asked,
          decide: { approve: { ok: false, reason: blocked }, reject: { ok: true } },
          expiresAt: "2026-11-10T10:00:00Z",
          status: "pending",
        },
        { note: blocked, status: "pending" },
      ],
      [
        {
          ...asked,
          decide: {
            approve: { ok: false, reason: "Only owners and admins…" },
            reject: { ok: false, reason: "Only owners and admins…" },
          },
          expiresAt: "2026-11-10T10:00:00Z",
          status: "pending",
        },
        { note: waiting, status: "pending" },
      ],
      [
        { ...asked, ...decided, run: { state: "succeeded" }, status: "approved" },
        { note: "Approved by Ada: it ran.", status: "done" },
      ],
      [
        {
          ...asked,
          ...decided,
          decidedByName: null,
          run: { state: "succeeded" },
          status: "approved",
        },
        { note: "Approved: it ran.", status: "done" },
      ],
      [
        { ...asked, ...decided, run: { state: "running" }, status: "approved" },
        { note: "Approved by Ada: it's running.", status: "running" },
      ],
      [
        { ...asked, ...decided, run: { error: "Gone.", state: "failed" }, status: "approved" },
        { note: "Approved, but the change failed: Gone.", status: "error" },
      ],
      [
        { ...asked, ...decided, run: { state: "unknown" }, status: "approved" },
        {
          note: "Approved by Ada, but it stopped before saying whether it ran.",
          status: "pending",
        },
      ],
      [
        { ...asked, ...decided, status: "rejected" },
        { note: "Rejected by Ada: it won't run.", status: "denied" },
      ],
      [
        { ...asked, ...decided, decidedByName: null, status: "rejected" },
        { note: "Rejected: it won't run.", status: "denied" },
      ],
      [
        { ...asked, expiresAt: "2026-11-10T10:00:00Z", status: "expired" },
        { note: "Nobody approved it in time: it didn't run.", status: "denied" },
      ],
    ];
    for (const [approval, expected] of cases) {
      assert.deepEqual(heldOutcome(approval), expected, JSON.stringify(approval));
    }
  });
});
