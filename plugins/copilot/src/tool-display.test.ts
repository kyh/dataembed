import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentCatalog, ownInputOf, procedureAt, SUBJECT_KEYS } from "@repo/contract/agent-catalog";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import {
  alwaysAllowNote,
  approvalGroups,
  describeToolCall,
  heldOutcome,
  heldRefetchMs,
} from "./tool-display.ts";
import type { ApprovalValue } from "./tool-display.ts";

const shownAs = (text: string) => ({ kind: "text", text });
const shownNone = (text: string) => ({ kind: "none", text });

const rowsOf = (input: JsonObject, toolName = "some_tool") => {
  const [group] = approvalGroups(toolName, input);
  assert.ok(group, "the input has rows");

  return group.fields;
};

const shownFields = (value: ApprovalValue | undefined) => {
  assert.equal(value?.kind, "fields");

  return value.fields.map((field) => [field.label, field.value]);
};

const groupsOf = (toolName: string, input: JsonObject) =>
  approvalGroups(toolName, input).map((group) => [
    group.heading,
    group.fields.map((field) => [field.label, field.value]),
  ]);

const shownTexts: (value: ApprovalValue) => string[] = (value: ApprovalValue) => {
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
      done: "List records: companies",
      failed: "Failed: List records: companies",
      icon: "read",
      running: "List records: companies…",
      stopped: "Stopped: List records: companies",
    });
    assert.equal(
      describeToolCall("members_remove", { email: "ada@acme.com" }).approval,
      "Remove a member: ada@acme.com",
    );
    assert.equal(
      describeToolCall("records_delete", { object: "people", recordIds: ["1", "2", "3"] }).approval,
      "Delete records: people · 3 records",
    );
    assert.equal(
      describeToolCall("actions_run", {
        actionId: "find-records",
        pluginId: "web-search",
        target: { object: "companies" },
      }).approval,
      "Run a plugin action: web-search · find-records · companies",
    );
    assert.equal(
      describeToolCall("plugins_set_enabled", { enabled: false, pluginId: "ai-fill" }).approval,
      "Enable or disable a plugin: ai-fill · off",
    );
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
    assert.equal(describeToolCall("layouts_update", {}).icon, "add");
  });

  test("every write can name its subject: its input has a key the title tells", () => {
    const told = new Set<string>([
      ...SUBJECT_KEYS,
      "activityIds",
      "objects",
      "ops",
      "records",
      "recordIds",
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
        assert.ok(
          ["data_sources_connect_sample", "workspaces_leave"].includes(tool.name),
          tool.name,
        );
        continue;
      }

      assert.ok(
        fields.some((field) => told.has(field)),
        `${tool.name} (${fields.join(", ")}) has no subject the card can show`,
      );
    }
  });

  test("survives malformed input", () => {
    assert.equal(describeToolCall("records_list", { object: 42 }).running, "List records…");
  });

  test("falls back to the humanized tool name for tools it doesn't know", () => {
    const display = describeToolCall("load_skill", {});
    assert.equal(display.running, "Running Load skill");
    assert.equal(display.approval, "Allow Load skill?");
    assert.equal(display.icon, "tool");
  });

  test("screen_show reads as what it does to the person's screen", () => {
    const display = describeToolCall("screen_show", { object: "deals" });

    assert.equal(display.done, "Showed it on your screen");
    assert.equal(display.icon, "read");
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
        config: { filter: { join: "and" }, sorts: [{ field: "stage", direction: "asc" }] },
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
                        { key: "field", label: "Field", value: shownAs("stage") },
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
      groupsOf("records_update", { records: [{ recordId: "7", values: { record_id: "x" } }] }),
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
      records: [{ recordId: "7", values: { meta } }],
    });

    assert.deepEqual(values, [
      null,
      [
        ["Record ID", shownAs("7")],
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
      ["actions_run", "input", "Input"],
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
        config: { options: [{ color_name: "red" }] },
      },
      "fields_update",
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
    ]);
  });

  test("a null clears a setting or a field; in a value it is stored as a null", () => {
    assert.deepEqual(rowsOf({ description: null }, "views_update"), [
      { key: "description", label: "Description", value: shownNone("(clear)") },
    ]);

    const [, values] = groupsOf("records_update", {
      object: "deals",
      records: [
        { recordId: "7", values: { meta: { gone: null, list: [null, "kept"] }, stage: null } },
      ],
    });

    assert.deepEqual(values, [
      null,
      [
        ["Record ID", shownAs("7")],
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

  test("a record write lists its records, each value by a label, under what they go to", () => {
    assert.deepEqual(
      approvalGroups("records_update", {
        object: "deals",
        records: [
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

  test("a write's input fields all show, values or none", () => {
    assert.deepEqual(
      groupsOf("records_update", { object: "deals", records: [{ recordId: "7", values: {} }] }),
      [
        [null, [["Object", shownAs("deals")]]],
        [
          null,
          [
            ["Record ID", shownAs("7")],
            ["Values", shownNone("(none)")],
          ],
        ],
      ],
    );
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

  test("an empty input shows nothing", () => {
    assert.deepEqual(approvalGroups("some_tool", {}), []);
  });
});

describe("heldOutcome", () => {
  const asked: Omit<Extract<Approval, { status: "expired" }>, "expiresAt" | "status"> = {
    affectedRecords: null,
    agentSessionId: "s1",
    createdAt: "2026-11-09T10:00:00Z",
    id: "a1",
    input: { name: "Renamed" },
    procedure: "workspaces.setName",
    requester: { kind: "agent_session", label: "Copilot via Rae" },
    summary: "Rename the workspace",
  };

  const decided = { decidedAt: "2026-11-09T10:05:00Z", decidedByName: "Ada" };
  const waiting = `It can't be undone, so it waits for an owner or admin to allow it in ${AI_SETTINGS_LOCATION}.`;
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
        { ...asked, ...decided, run: { outcome: null, state: "succeeded" }, status: "approved" },
        { note: "Allowed by Ada: it ran.", status: "done" },
      ],
      [
        {
          ...asked,
          ...decided,
          run: { outcome: "Deleted 2 records.", state: "succeeded" },
          status: "approved",
        },
        { note: "Allowed by Ada: Deleted 2 records.", status: "done" },
      ],
      [
        { ...asked, ...decided, run: { outcome: null, state: "succeeded" }, status: "allowed" },
        { note: "Allowed by Ada: it ran.", status: "done" },
      ],
      [
        {
          ...asked,
          ...decided,
          decidedByName: null,
          run: { outcome: null, state: "succeeded" },
          status: "approved",
        },
        { note: "Allowed: it ran.", status: "done" },
      ],
      [
        { ...asked, ...decided, run: { state: "running" }, status: "approved" },
        { note: "Allowed by Ada: it's running.", status: "running" },
      ],
      [
        { ...asked, ...decided, run: { error: "Gone.", state: "failed" }, status: "approved" },
        { note: "Allowed, but the change failed: Gone.", status: "error" },
      ],
      [
        { ...asked, ...decided, run: { state: "unknown" }, status: "approved" },
        {
          note: "Allowed by Ada, but it stopped before saying whether it ran.",
          status: "pending",
        },
      ],
      [
        { ...asked, ...decided, status: "rejected" },
        { note: "Denied by Ada: it won't run.", status: "denied" },
      ],
      [
        { ...asked, ...decided, decidedByName: null, status: "rejected" },
        { note: "Denied: it won't run.", status: "denied" },
      ],
      [
        { ...asked, expiresAt: "2026-11-10T10:00:00Z", status: "expired" },
        { note: "Nobody allowed it in time: it didn't run.", status: "denied" },
      ],
    ];

    for (const [approval, expected] of cases) {
      assert.deepEqual(heldOutcome(approval), expected, JSON.stringify(approval));
    }
  });

  test("a held call keeps asking while a decision or its run may still change elsewhere", () => {
    const cases: [Approval | undefined, number | false][] = [
      [undefined, false],
      [
        {
          ...asked,
          decide: { approve: { ok: true }, reject: { ok: true } },
          expiresAt: "2026-11-10T10:00:00Z",
          status: "pending",
        },
        30_000,
      ],
      [{ ...asked, ...decided, run: { state: "running" }, status: "approved" }, 5000],
      [{ ...asked, ...decided, run: { state: "running" }, status: "allowed" }, 5000],
      [
        { ...asked, ...decided, run: { outcome: null, state: "succeeded" }, status: "approved" },
        false,
      ],
      [{ ...asked, ...decided, run: { state: "unknown" }, status: "approved" }, false],
      [{ ...asked, ...decided, status: "rejected" }, false],
      [{ ...asked, expiresAt: "2026-11-10T10:00:00Z", status: "expired" }, false],
    ];

    for (const [approval, expected] of cases) {
      assert.equal(heldRefetchMs(approval), expected, JSON.stringify(approval));
    }
  });

  test("Always allow says it reaches this thread and this tool, by the tool's title", () => {
    assert.equal(
      alwaysAllowNote("records_delete"),
      "Always allow “Delete records” in this thread: it won't ask again.",
    );
    assert.equal(
      alwaysAllowNote("gone_tool"),
      "Always allow “Gone tool” in this thread: it won't ask again.",
    );
  });
});
