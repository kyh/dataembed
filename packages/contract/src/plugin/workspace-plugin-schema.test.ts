import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonObject } from "../value/value-schema";
import { jsonValueSchema } from "../value/value-schema";
import { accessAt } from "../index";
import type { Layers } from "../layer/layer-schema";
import { UI_SPEC_FIXTURE } from "./ui-spec.fixture";
import type { ShownWorkspacePlugin } from "./workspace-plugin-schema";
import {
  changedPluginName,
  checkWorkspacePluginManifest,
  isWorkspacePluginId,
  manifestSummaryOf,
  MAX_WORKSPACE_PLUGIN_PANELS,
  shownWorkspacePlugin,
  storedPanelSchema,
  workspacePluginDiagnostics,
  workspacePluginManifestSchema,
} from "./workspace-plugin-schema";

const named = (name: string) => ({ value: { name, panels: [] } });

const SPEC_PANEL = {
  body: { kind: "spec", spec: UI_SPEC_FIXTURE },
  default: { order: 30 },
  icon: "chart-line",
  id: "deals",
  slot: "record.aside",
  title: "Open deals",
  when: { objects: ["companies"] },
};

const FRAME_PANEL = {
  body: { calls: ["records.list"], html: "<p>Hi</p>", kind: "frame" },
  icon: "layers",
  id: "board",
  slot: "home.main",
  title: "Board",
};

const manifestOf = (panels: readonly object[], overrides: JsonObject = {}) => ({
  description: "A company's open deals.",
  icon: "chart-line",
  id: "ws-pipeline",
  name: "Pipeline",
  panels,
  ...overrides,
});

const issuesOf = (manifest: ReturnType<typeof manifestOf>) => {
  const parsed = workspacePluginManifestSchema.safeParse(manifest);

  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
};

describe("a workspace plugin's manifest", () => {
  test("takes spec and frame panels in the additive slots", () => {
    assert.deepEqual(issuesOf(manifestOf([SPEC_PANEL, FRAME_PANEL])), []);
  });

  test("is named ws-, holds 1 to 10 panels with unique ids, and no side panel", () => {
    assert.equal(issuesOf(manifestOf([SPEC_PANEL], { id: "pipeline" })).length, 1);
    assert.equal(issuesOf(manifestOf([])).length, 1);

    const many = Array.from({ length: MAX_WORKSPACE_PLUGIN_PANELS + 1 }, (_, index) => ({
      ...FRAME_PANEL,
      id: `board${index}`,
    }));

    assert.equal(issuesOf(manifestOf(many)).length, 1);
    assert.deepEqual(issuesOf(manifestOf([FRAME_PANEL, FRAME_PANEL])), [
      "panels.1.id: Panel ids are unique: board is used twice",
    ]);
    assert.notDeepEqual(issuesOf(manifestOf([{ ...FRAME_PANEL, slot: "shell.aside" }])), []);
  });

  test("keeps when to a record page's panels, and a body to its kinds", () => {
    assert.deepEqual(issuesOf(manifestOf([{ ...FRAME_PANEL, when: { objects: ["deals"] } }])), [
      "panels.0.when: Only a record page's panels (record.aside, record.tabs) take a when",
    ]);
    assert.notDeepEqual(
      issuesOf(manifestOf([{ ...FRAME_PANEL, body: { html: "<p></p>", kind: "script" } }])),
      [],
    );
  });

  test("refuses a when naming no field type, yet still reads one stored so", () => {
    const panel = { ...SPEC_PANEL, when: { attributeTypes: ["select", "kanban/board"] } };
    assert.equal(issuesOf(manifestOf([panel])).length, 1);
    assert.deepEqual(
      issuesOf(manifestOf([{ ...panel, when: { attributeTypes: ["select"] } }])),
      [],
    );
    assert.deepEqual(storedPanelSchema.parse(panel).when, panel.when);
  });

  test("reads a stored panel whose icon a later build dropped, as the plug", () => {
    assert.equal(storedPanelSchema.parse({ ...SPEC_PANEL, icon: "no-such-icon" }).icon, "plug");
  });

  test("checked from plain JSON, names each problem where it is", () => {
    const checked = checkWorkspacePluginManifest(
      jsonValueSchema.parse(manifestOf([SPEC_PANEL, FRAME_PANEL])),
      accessAt,
    );

    assert.equal(checked.ok, true);
    assert.deepEqual(
      checkWorkspacePluginManifest(
        jsonValueSchema.parse(
          manifestOf([FRAME_PANEL, { ...FRAME_PANEL, id: "other", slot: "side" }], { name: 7 }),
        ),
        accessAt,
      ),
      {
        diagnostics: [
          { message: "Invalid input: expected string, received number", path: "name" },
          {
            message:
              'Invalid option: expected one of "home.main"|"shell.sidebar"|"record.aside"|"record.tabs"',
            path: "panels[1].slot",
          },
        ],
        ok: false,
      },
    );
    assert.deepEqual(checkWorkspacePluginManifest([], accessAt), {
      diagnostics: [
        { message: "Invalid input: expected object, received array", path: "manifest" },
      ],
      ok: false,
    });
  });

  test("that parses still fails on a call no panel may make", () => {
    const frame = { ...FRAME_PANEL, body: { ...FRAME_PANEL.body, calls: ["plugins.create"] } };

    const checked = checkWorkspacePluginManifest(
      jsonValueSchema.parse(manifestOf([SPEC_PANEL, frame])),
      accessAt,
    );

    assert.equal(checked.ok, false);
    assert.deepEqual(checked.ok ? [] : checked.diagnostics.map(({ path }) => path), [
      "panels[1].body.calls[0]",
    ]);
  });

  test("is summed up for the activity log without its panels' bodies", () => {
    const manifest = jsonValueSchema.parse(manifestOf([SPEC_PANEL, FRAME_PANEL]));
    assert.deepEqual(manifestSummaryOf(manifest), {
      name: "Pipeline",
      panels: [
        { id: "deals", kind: "spec", slot: "record.aside", title: "Open deals" },
        { id: "board", kind: "frame", slot: "home.main", title: "Board" },
      ],
    });
    assert.equal(manifestSummaryOf({ name: "Pipeline" }), null);
  });

  test("a change to it goes by its name after the change, else before it", () => {
    assert.equal(
      changedPluginName({ after: { manifest: named("New") }, before: { manifest: named("Old") } }),
      "New",
    );
    assert.equal(changedPluginName({ after: {}, before: { manifest: named("Old") } }), "Old");
    assert.equal(changedPluginName({ after: {}, before: {} }), null, "once cleared");
  });

  test("tells a workspace plugin's id from a bundled one's", () => {
    assert.equal(isWorkspacePluginId("ws-pipeline"), true);
    assert.equal(isWorkspacePluginId("kanban"), false);
    assert.equal(isWorkspacePluginId(null), false);
  });
});

describe("shownWorkspacePlugin", () => {
  const ours = { name: "Ours", panels: [] };
  const mine = { name: "Mine", panels: [] };
  const theirs = { name: "Theirs", panels: [] };

  test("is the reader's own while it was set over what everyone has now, else everyone's", () => {
    const cases: (Layers & { expected: ShownWorkspacePlugin | null; name: string })[] = [
      { everyone: {}, expected: null, me: {}, name: "none" },
      {
        everyone: { manifest: { value: ours } },
        expected: { manifest: ours, version: "everyone" },
        me: {},
        name: "everyone's alone",
      },
      {
        everyone: {},
        expected: { manifest: mine, version: "mine" },
        me: { manifest: { value: mine } },
        name: "the reader's own alone",
      },
      {
        everyone: { manifest: { value: ours } },
        expected: { manifest: mine, version: "mine_over_everyone" },
        me: { manifest: { base: ours, value: mine } },
        name: "the reader's own over everyone's",
      },
      {
        everyone: { manifest: { value: theirs } },
        expected: { manifest: theirs, version: "everyone" },
        me: { manifest: { base: ours, value: mine } },
        name: "own over a version everyone has since changed",
      },
      {
        everyone: {},
        expected: null,
        me: { manifest: { base: ours, value: mine } },
        name: "own over a version everyone has since lost",
      },
      {
        everyone: { manifest: { value: ours } },
        expected: { manifest: ours, version: "everyone" },
        me: { manifest: { value: mine } },
        name: "own from before everyone had one",
      },
    ];

    for (const { everyone, expected, me, name } of cases) {
      assert.deepEqual(shownWorkspacePlugin({ everyone, me }), expected, name);
    }
  });
});

describe("workspacePluginDiagnostics", () => {
  test("a manifest that works has none", () => {
    const manifest = workspacePluginManifestSchema.parse(manifestOf([SPEC_PANEL, FRAME_PANEL]));
    assert.deepEqual(workspacePluginDiagnostics(manifest.panels, accessAt), []);
  });

  test("names each call a frame may never make, by where it is declared", () => {
    const calls = ["records.list", "dataSources.testConnection", "views.create", "plugins.create"];

    const diagnostics = workspacePluginDiagnostics(
      [{ body: { calls, html: "<p></p>", kind: "frame" }, slot: "home.main" }],
      accessAt,
    );

    assert.deepEqual(
      diagnostics.map(({ path }) => path),
      ["panels[0].body.calls[1]", "panels[0].body.calls[2]", "panels[0].body.calls[3]"],
    );
    assert.match(diagnostics[0]?.message ?? "", /owners and admins/u);
  });

  test("names a spec's problems, and where a stored one no longer parses", () => {
    const button = {
      action: { call: "records.delete", input: { object: "deals", recordId: "1" } },
      label: "Delete",
      type: "button",
    };

    assert.deepEqual(
      workspacePluginDiagnostics(
        [{ body: { kind: "spec", spec: { root: button } }, slot: "home.main" }],
        accessAt,
      ),
      [
        {
          message: "records.delete can't be undone, so a panel may not call it",
          path: "panels[0].body.spec.root.action.call",
        },
      ],
    );

    const stored = workspacePluginDiagnostics(
      [{ body: { kind: "spec", spec: { root: { type: "sparkline" } } }, slot: "home.main" }],
      accessAt,
    );

    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.path, "panels[0].body.spec.root.type");
  });
});
