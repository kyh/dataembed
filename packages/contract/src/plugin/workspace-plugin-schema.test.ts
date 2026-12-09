import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { accessAt } from "../index.ts";
import type { Layers } from "../layer/layer-schema.ts";
import type { JsonObject } from "../value/value-schema.ts";
import { jsonValueSchema } from "../value/value-schema.ts";
import { UI_SPEC_FIXTURE } from "./ui-spec.fixture.ts";
import type { ShownWorkspacePlugin } from "./workspace-plugin-schema.ts";
import {
  changedPluginName,
  checkWorkspacePluginManifest,
  freeCopyIdOf,
  isListedPage,
  isWorkspacePluginId,
  manifestSummaryOf,
  MAX_WORKSPACE_PLUGIN_PANELS,
  shownWorkspacePlugin,
  storedPanelSchema,
  workspacePluginCopyOf,
  workspacePluginDiagnostics,
  workspacePluginManifestSchema,
} from "./workspace-plugin-schema.ts";

const named = (name: string) => ({ value: { name, panels: [] } });

const SPEC_PANEL = {
  body: { kind: "spec", spec: UI_SPEC_FIXTURE },
  default: { order: 30 },
  icon: "chart-line",
  id: "deals",
  place: "record.side",
  title: "Open deals",
  when: { objects: ["companies"] },
};

const FRAME_PANEL = {
  body: { calls: ["records.list"], html: "<p>Hi</p>", kind: "frame" },
  icon: "layers",
  id: "board",
  place: "home",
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
  test("takes spec and frame panels in the additive places", () => {
    assert.deepEqual(issuesOf(manifestOf([SPEC_PANEL, FRAME_PANEL])), []);
  });

  test("is named ws-, holds up to 10 panels with unique ids, and nothing beside", () => {
    assert.equal(issuesOf(manifestOf([SPEC_PANEL], { id: "pipeline" })).length, 1);
    assert.equal(issuesOf(manifestOf([])).length, 1);

    const many = Array.from({ length: MAX_WORKSPACE_PLUGIN_PANELS + 1 }, (_, index) => ({
      ...FRAME_PANEL,
      id: `board${index}`,
    }));

    assert.equal(issuesOf(manifestOf(many)).length, 1);
    assert.deepEqual(issuesOf(manifestOf([FRAME_PANEL, FRAME_PANEL])), [
      "panels.1.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: board is used twice",
    ]);
    assert.notDeepEqual(issuesOf(manifestOf([{ ...FRAME_PANEL, place: "beside" }])), []);
  });

  test("may hold only themes, only instructions or only skills, but not nothing", () => {
    const theme = {
      id: "dusk",
      theme: { colors: { light: { primary: "#336699" } } },
      title: "Dusk",
    };

    assert.deepEqual(issuesOf(manifestOf([], { themes: [theme] })), []);
    assert.deepEqual(issuesOf(manifestOf([], { instructions: "Deals are in USD." })), []);
    assert.notDeepEqual(issuesOf(manifestOf([], { instructions: "x".repeat(2001) })), []);
    assert.deepEqual(issuesOf(manifestOf([])), [
      "panels: A plugin adds at least one panel, page, theme, template, action, skill, profile or instructions",
    ]);
    assert.deepEqual(issuesOf(manifestOf([], { themes: [theme, theme] })), [
      "themes.1.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: dusk is used twice",
    ]);
    assert.deepEqual(issuesOf(manifestOf([FRAME_PANEL], { themes: [{ ...theme, id: "board" }] })), [
      "themes.0.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: board is used twice",
    ]);
    assert.notDeepEqual(
      issuesOf(manifestOf([], { themes: [{ ...theme, theme: { radius: "big" } }] })),
      [],
    );
  });

  test("holds skills: kebab-case ids, a description and steps, write scope unless it says less", () => {
    const skill = { body: "1. Read the deals.", description: "Review deals.", id: "deal-review" };
    const parsed = workspacePluginManifestSchema.parse(manifestOf([], { skills: [skill] }));

    assert.equal(parsed.skills[0]?.scope, "write");
    assert.deepEqual(issuesOf(manifestOf([], { skills: [{ ...skill, scope: "read" }] })), []);
    assert.deepEqual(issuesOf(manifestOf([], { skills: [{ ...skill, id: "Deal Review" }] })), [
      "skills.0.id: kebab-case, starting with a letter, at most 48 characters",
    ]);
    assert.notDeepEqual(issuesOf(manifestOf([], { skills: [{ ...skill, body: "" }] })), []);
    assert.deepEqual(
      issuesOf(manifestOf([], { skills: [{ ...skill, description: "Review deals.\nWeekly." }] })),
      ["skills.0.description: one line, no line breaks"],
    );
    assert.notDeepEqual(
      issuesOf(manifestOf([], { skills: [{ ...skill, body: "x".repeat(8001) }] })),
      [],
    );
    assert.deepEqual(issuesOf(manifestOf([FRAME_PANEL], { skills: [{ ...skill, id: "board" }] })), [
      "skills.0.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: board is used twice",
    ]);
    assert.equal(
      issuesOf(
        manifestOf([], {
          skills: Array.from({ length: 11 }, (_, index) => ({ ...skill, id: `s${index}` })),
        }),
      ).length,
      1,
    );
  });

  test("holds up to 5 profiles: a title, and instructions, skills and MCP servers if it wants them", () => {
    const profile = { id: "sdr", title: "SDR" };

    assert.deepEqual(
      issuesOf(manifestOf([], { profiles: [profile] })),
      [],
      "a profile alone is a plugin",
    );
    assert.deepEqual(
      issuesOf(
        manifestOf([], {
          profiles: [
            {
              ...profile,
              description: "Prospecting.",
              instructions: "Book the meeting.",
              mcpServers: ["slack"],
              skills: ["pipeline-review"],
            },
          ],
        }),
      ),
      [],
    );
    assert.notDeepEqual(issuesOf(manifestOf([], { profiles: [{ ...profile, tools: ["x"] }] })), []);
    assert.notDeepEqual(issuesOf(manifestOf([], { profiles: [{ id: "sdr" }] })), []);
    assert.equal(
      issuesOf(
        manifestOf([], {
          profiles: Array.from({ length: 6 }, (_, index) => ({ ...profile, id: `p${index}` })),
        }),
      ).length,
      1,
    );
  });

  test("may hold a template: a frame, a theme, and the shell and home page as it lays them out", () => {
    const template = {
      frame: "tabs",
      id: "calm",
      layouts: { home: { items: { "ws-pipeline/board": { hidden: false } } } },
      theme: "ws-pipeline/dusk",
      title: "Calm",
    };

    assert.deepEqual(issuesOf(manifestOf([], { templates: [template] })), []);
    assert.deepEqual(
      issuesOf(manifestOf([FRAME_PANEL], { templates: [{ ...template, id: "board" }] })),
      [
        "templates.0.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: board is used twice",
      ],
    );
    assert.notDeepEqual(
      issuesOf(manifestOf([], { templates: [{ ...template, frame: "floating" }] })),
      [],
    );
    assert.notDeepEqual(
      issuesOf(
        manifestOf([], { templates: [{ ...template, layouts: { record: { items: {} } } }] }),
      ),
      [],
    );
  });

  test("keeps when to a record page's panels, and a body to its kinds", () => {
    assert.deepEqual(issuesOf(manifestOf([{ ...FRAME_PANEL, when: { objects: ["deals"] } }])), [
      "panels.0.when: Only a record page's panels (record.side, record.tabs) take a when",
    ]);
    assert.notDeepEqual(
      issuesOf(manifestOf([{ ...FRAME_PANEL, body: { html: "<p></p>", kind: "script" } }])),
      [],
    );
  });

  test("refuses a when naming no field type, yet still reads one stored so", () => {
    const panel = { ...SPEC_PANEL, when: { fieldTypes: ["select", "kanban/board"] } };
    assert.equal(issuesOf(manifestOf([panel])).length, 1);
    assert.deepEqual(issuesOf(manifestOf([{ ...panel, when: { fieldTypes: ["select"] } }])), []);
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
          manifestOf([FRAME_PANEL, { ...FRAME_PANEL, id: "other", place: "side" }], { name: 7 }),
        ),
        accessAt,
      ),
      {
        diagnostics: [
          { message: "Invalid input: expected string, received number", path: "name" },
          {
            message: 'Invalid option: expected one of "home"|"sidebar"|"record.side"|"record.tabs"',
            path: "panels[1].place",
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
        { id: "deals", kind: "spec", place: "record.side", title: "Open deals" },
        { id: "board", kind: "frame", place: "home", title: "Board" },
      ],
      templates: [],
      themes: [],
    });
    assert.deepEqual(
      manifestSummaryOf(
        jsonValueSchema.parse(
          manifestOf([], { themes: [{ id: "dusk", theme: {}, title: "Dusk" }] }),
        ),
      )?.themes,
      [{ id: "dusk", title: "Dusk" }],
    );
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
    assert.deepEqual(workspacePluginDiagnostics(manifest, accessAt), []);
  });

  test("names each call a frame may never make, by where it is declared", () => {
    const calls = ["records.list", "dataSources.testConnection", "views.create", "plugins.create"];

    const diagnostics = workspacePluginDiagnostics(
      { pages: [], panels: [{ body: { calls, html: "<p></p>", kind: "frame" }, place: "home" }] },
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
        { pages: [], panels: [{ body: { kind: "spec", spec: { root: button } }, place: "home" }] },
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
      {
        pages: [],
        panels: [{ body: { kind: "spec", spec: { root: { type: "sparkline" } } }, place: "home" }],
      },
      accessAt,
    );

    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.path, "panels[0].body.spec.root.type");
  });
});

describe("a workspace plugin's copy", () => {
  test("takes the first free id, and moves the references to its own contributions", () => {
    assert.equal(freeCopyIdOf("ws-today", new Set()), "ws-today-copy");
    assert.equal(
      freeCopyIdOf("ws-today", new Set(["ws-today-copy", "ws-today-copy-2"])),
      "ws-today-copy-3",
    );

    const copy = workspacePluginCopyOf(
      {
        actions: [],
        description: "Calm.",
        profiles: [{ id: "calm", instructions: "Be calm.", title: "Calm" }],
        icon: "palette",
        id: "ws-calm",
        instructions: "Answer calmly.",
        name: "Calm",
        pages: [],
        panels: [],
        skills: [
          { body: "# Weekly review", description: "Review the week.", id: "weekly", scope: "read" },
        ],
        templates: [
          {
            id: "template",
            layouts: { home: { items: { "ws-calm/today": { hidden: false } }, order: {} } },
            theme: "ws-calm/theme",
            title: "Calm",
          },
        ],
        themes: [{ id: "theme", theme: {}, title: "Calm" }],
      },
      { id: "ws-calm-copy", name: "Calm copy" },
    );

    assert.ok(workspacePluginManifestSchema.safeParse(copy).success);
    assert.equal(copy.id, "ws-calm-copy");
    assert.match(JSON.stringify(copy), /"ws-calm-copy\/today".*"ws-calm-copy\/theme"/u);
    assert.doesNotMatch(JSON.stringify(copy), /"ws-calm\//u);
    assert.equal(copy.instructions, "Answer calmly.");
    assert.deepEqual(copy.skills, [
      { body: "# Weekly review", description: "Review the week.", id: "weekly", scope: "read" },
    ]);
  });
});

describe("a workspace plugin's pages", () => {
  const overview = {
    body: {
      kind: "spec",
      spec: {
        data: {
          company: {
            input: { object: "companies", recordId: { $param: "company" } },
            procedure: "records.get",
          },
        },
        root: { data: "company", type: "recordFields" },
      },
    },
    icon: "building-2",
    id: "account",
    params: { company: { description: "A company's id" } },
    title: "Account",
  };

  const review = {
    body: {
      kind: "spec",
      spec: {
        data: { companies: { input: { object: "companies" }, procedure: "records.list" } },
        root: {
          data: "companies",
          open: { page: "account", param: "company" },
          type: "recordTable",
          columns: ["industry"],
        },
      },
    },
    icon: "chart-line",
    id: "review",
    title: "Review",
  };

  test("a plugin of pages alone checks, each page's spec held to its own params", () => {
    assert.deepEqual(
      checkWorkspacePluginManifest(
        jsonValueSchema.parse(manifestOf([], { pages: [review, overview] })),
        accessAt,
      ),
      {
        manifest: workspacePluginManifestSchema.parse(
          manifestOf([], { pages: [review, overview] }),
        ),
        ok: true,
      },
    );

    const checked = checkWorkspacePluginManifest(
      jsonValueSchema.parse(manifestOf([], { pages: [review] })),
      accessAt,
    );

    assert.deepEqual(checked.ok ? [] : checked.diagnostics.map(({ path }) => path), [
      "pages[0].body.spec.root.open.page",
    ]);
  });

  test("a frame page takes no params, and ids are unique across panels and pages", () => {
    const frame = { ...overview, body: FRAME_PANEL.body };

    assert.deepEqual(issuesOf(manifestOf([], { pages: [frame] })), [
      "pages.0.params: A frame page takes no params: only a spec reads them",
    ]);
    assert.deepEqual(issuesOf(manifestOf([FRAME_PANEL], { pages: [{ ...review, id: "board" }] })), [
      "pages.0.id: Ids are unique across panels, pages, themes, templates, actions, skills and profiles: board is used twice",
    ]);
  });

  test("the sidebar lists a page unless it needs a param", () => {
    assert.equal(isListedPage({ params: {} }), true);
    assert.equal(isListedPage({ params: { tab: { description: "A tab", optional: true } } }), true);
    assert.equal(isListedPage({ params: overview.params }), false);
  });
});
