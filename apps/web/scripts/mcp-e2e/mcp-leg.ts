/**
 * The MCP leg: API keys drive every tool against the dev server. The owner's admin key walks
 * through credentials and data sources, the schema, page layouts, records, plugins, the team, keys
 * and the workspace's name, then deletes what it made; the admin's key, an admin key that issues
 * keys, a key with the default scope (write) and a read key cover what only they can show.
 * Expected tool lists come from the registry, so a change of access shows up here as a failure.
 */
import assert from "node:assert/strict";

import type { Scope } from "@repo/contract/access";
import { excludedOperations, toolNameOf } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { agentToolsFor } from "@repo/service/agent-tools/registry";
import { z } from "zod";

import type { Agent } from "./agents";
import { callFails, callOk, connectAgent, mcpStatus, v1 } from "./agents";
import type { Person } from "./people";
import { rpcOk } from "./people";
import { SCRATCH_SCHEMA, scratchConnection } from "./scratch-database";
import { keyTokenOf, listedViewsOf, membersOf, workspaceOf } from "./shapes";

/** An API key the e2e made, connected over MCP. */
export interface KeyAgent {
  agent: Agent;
  id: string;
  role: MemberRole;
  scope: Scope;
  token: string;
}

export interface McpLeg {
  admin: Person;
  /** K_admin: the admin's, with admin. */
  adminKey: KeyAgent;
  /** K_default: the scope a new key starts with. */
  defaultKey: KeyAgent;
  /** K_issuer: the owner's, with admin; it issues a key and is revoked with it. */
  issuerKey: KeyAgent;
  member: Person;
  origin: string;
  owner: Person;
  /** K_owner: the owner's, with admin. */
  ownerKey: KeyAgent;
  /** K_read: the owner's, with read. */
  readKey: KeyAgent;
  /** Removed by the owner's key in the team step. */
  spare: Person;
  workspace: { id: string; name: string; slug: string };
}

/** An API key, as the tool lists the registry builds for one see it. */
const KEY_ACTOR = { id: "key", name: "Key", type: "api_key" } as const;

/** The tools the registry lists for a key with this scope whose creator has this role. */
const expectedTools = (role: MemberRole, scope: Scope) =>
  agentToolsFor({ actor: KEY_ACTOR, role, scope })
    .map((tool) => tool.name)
    .toSorted();

const SOURCE = "E2E source";
const SOURCE_RENAMED = "E2E source (renamed)";

const objectOf = z.object({ object: z.object({ id: z.string(), slug: z.string() }) });
const attributeOf = z.object({ attribute: z.object({ id: z.string(), slug: z.string() }) });
const viewOf = z.object({ view: z.object({ id: z.string() }) });
const recordRef = z.object({ id: z.string(), label: z.string().nullable(), url: z.string() });
const createdManyOf = z.object({ count: z.number(), records: z.array(recordRef) });
const writtenOneOf = z.object({
  record: recordRef.extend({ values: z.record(z.string(), z.unknown()) }),
});
const recordListOf = z.object({
  records: z.array(recordRef.extend({ values: z.record(z.string(), z.unknown()) })),
});
const searchOf = z.object({ results: z.array(z.object({ id: z.string(), label: z.string() })) });
const relatedOf = z.object({
  related: z.array(z.object({ object: z.string(), records: z.array(recordRef), via: z.string() })),
});
const eventsOf = z.object({ events: z.array(z.record(z.string(), z.unknown())).min(1) });
const activityOf = z.object({ activity: z.array(z.object({ recordId: z.string() }).loose()) });
const connectionTestOf = z.object({
  ok: z.literal(true),
  server: z.string(),
  warnings: z.array(z.object({ code: z.string(), message: z.string() }).loose()),
});
const dataSourceOf = z.object({
  dataSource: z.object({
    connection: z.object({ host: z.string() }).loose().nullable(),
    id: z.string(),
    name: z.string(),
  }),
});
const introspectOf = z.object({
  tables: z.array(z.object({ table: z.string() }).loose()).min(1),
});
const importedOf = z.object({ imported: z.array(z.object({ slug: z.string() })).min(1) });
const describedAttribute = z.object({ slug: z.string() }).loose();
const presentedObjectOf = z.object({
  attributes: z.array(describedAttribute),
  views: z.array(z.object({ config: z.unknown(), id: z.string() }).loose()),
});
const pluginOf = z.object({ plugin: z.object({ state: z.string(), tier: z.string() }) });
const contributionsOf = z.object({
  plugin: z.object({
    contributions: z.array(
      z.object({ id: z.string(), kind: z.string(), options: z.json().optional() }).loose(),
    ),
  }),
});
/** A board's options as JSON Schema: its group-by field names a select field. */
const boardOptionsOf = z.object({
  properties: z.object({
    groupBy: z.object({ "x-dataembed-attribute": z.object({ types: z.array(z.string()) }) }),
  }),
  required: z.array(z.string()),
});
const presentedViewOf = z.object({
  view: z.object({
    id: z.string(),
    options: z.object({ groupBy: z.string().optional() }).loose(),
    type: z.string(),
    url: z.string(),
  }),
});
const invitationOf = z.object({
  invitation: z.object({ email: z.string(), id: z.string(), url: z.string() }),
});
const invitationsOf = z.object({
  invitations: z.array(z.object({ email: z.string(), url: z.string() }).loose()),
});
const memberOf = z.object({ member: z.object({ email: z.string(), role: z.string() }) });
const keysOf = z.object({
  apiKeys: z.array(
    z.object({ id: z.string(), issuedByName: z.string().nullable(), name: z.string() }).loose(),
  ),
});

/** Every key lists exactly the tools the registry gives its scope and its creator's role. */
export const checkToolLists = async (keys: readonly KeyAgent[]) => {
  for (const key of keys) {
    const names = await key.agent.toolNames();
    assert.deepEqual(names, expectedTools(key.role, key.scope), `${key.agent.label}'s tools`);
    console.log(`  ${key.agent.label}: ${names.length} tools`);
  }
};

/** 2.1: what any member's key may read. */
const readTheWorkspace = async (owner: Agent) => {
  await callOk(owner, "workspace_describe");
  workspaceOf.parse(await callOk(owner, "workspace_get"));
  await callOk(owner, "workspace_members");
  await callOk(owner, "plugins_list");
  await callOk(owner, "plugins_get", { pluginId: "web-search" });
  const coreViews = await callOk(owner, "plugins_get", { pluginId: "core-views" });
  const builtIn = pluginOf.parse(coreViews);
  assert.deepEqual(builtIn.plugin, { state: "enabled", tier: "core" }, "a built-in plugin");
  assert.ok(
    contributionsOf
      .parse(coreViews)
      .plugin.contributions.some((each) => each.kind === "viewTypes" && each.id === "table"),
    "the table is core-views' view type",
  );
  const [board] = contributionsOf.parse(await callOk(owner, "plugins_get", { pluginId: "kanban" }))
    .plugin.contributions;
  const boardOptions = boardOptionsOf.parse(board?.options);
  assert.deepEqual(boardOptions.properties.groupBy["x-dataembed-attribute"].types, ["select"]);
  assert.ok(boardOptions.required.includes("groupBy"), "a board needs its group-by field");
  await callOk(owner, "plugins_list_actions");
};

/** 2.2: connect the scratch database, import its tables, change and read the source. */
const connectDataSource = async (owner: Agent, defaults: Agent) => {
  const connection = scratchConnection();
  connectionTestOf.parse(await callOk(owner, "data_sources_test_connection", { connection }));
  dataSourceOf.parse(
    await callOk(owner, "data_sources_create", {
      connection,
      name: SOURCE,
      schemas: [SCRATCH_SCHEMA],
    }),
  );
  await callOk(owner, "data_sources_update_connection", { connection, dataSource: SOURCE });
  connectionTestOf.parse(await callOk(owner, "data_sources_test", { dataSource: SOURCE }));
  introspectOf.parse(await callOk(owner, "data_sources_introspect", { dataSource: SOURCE }));
  const contacts = introspectOf.parse(
    await callOk(owner, "data_sources_introspect", {
      dataSource: SOURCE,
      tables: [{ schema: SCRATCH_SCHEMA, table: "contacts" }],
    }),
  );
  assert.equal(contacts.tables.length, 1, "introspect with tables returns only those");
  const { imported } = importedOf.parse(
    await callOk(owner, "data_sources_import_tables", {
      dataSource: SOURCE,
      tables: [
        { schema: SCRATCH_SCHEMA, table: "accounts" },
        { schema: SCRATCH_SCHEMA, table: "contacts" },
      ],
    }),
  );
  assert.equal(imported.length, 2, "both tables are imported");
  await callOk(owner, "data_sources_sync", { dataSource: SOURCE });
  await callOk(owner, "data_sources_update", { dataSource: SOURCE, name: SOURCE_RENAMED });
  // The access mode changes with the connection: it takes the password.
  await callOk(owner, "data_sources_update_connection", {
    accessMode: "read_write",
    connection,
    dataSource: SOURCE_RENAMED,
    name: SOURCE,
  });
  await callOk(owner, "data_sources_update_connection", {
    accessMode: "read_only",
    connection,
    dataSource: SOURCE,
  });
  await callOk(owner, "data_sources_list");
  const read = dataSourceOf.parse(await callOk(owner, "data_sources_get", { dataSource: SOURCE }));
  assert.equal(
    read.dataSource.connection?.host,
    connection.host,
    "an owner's key reads the connection",
  );
  assert.equal(
    Object.hasOwn(read.dataSource.connection ?? {}, "password"),
    false,
    "never its password",
  );
  const masked = dataSourceOf.parse(
    await callOk(defaults, "data_sources_get", { dataSource: SOURCE }),
  );
  assert.equal(masked.dataSource.connection, null, "a key without admin doesn't");
};

interface MadeSchema {
  board: string;
  object: string;
  view: string;
}

/**
 * 2.3, views: a board of the projects by stage that a switch to a table and back keeps, one only
 * its maker sees, and an order everyone sees. `other` is a key acting for another member.
 */
const arrangeViews = async (owner: Agent, other: Agent, object: string) => {
  const board = presentedViewOf.parse(
    await callOk(owner, "views_create", {
      name: "Pipeline",
      object,
      options: { groupBy: "stage" },
      type: "kanban/board",
    }),
  ).view;
  assert.equal(board.type, "kanban/board");
  assert.equal(board.options.groupBy, "stage", "the board is grouped by its stage");
  assert.ok(board.url.endsWith(`?view=${board.id}`), `a link to the board: ${board.url}`);
  await callOk(owner, "views_update", { object, type: "table", view: "Pipeline" });
  const back = presentedViewOf.parse(
    await callOk(owner, "views_update", { object, type: "kanban/board", view: "Pipeline" }),
  ).view;
  assert.equal(back.options.groupBy, "stage", "a table and back keeps the board's options");
  await callFails(
    owner,
    "views_create",
    { name: "By notes", object, options: { groupBy: "notes" }, type: "kanban/board" },
    /it takes a Select field: stage/u,
  );
  const seenBy = async (agent: Agent) =>
    listedViewsOf
      .parse(await callOk(agent, "objects_get", { object }))
      .views.map((view) => view.name);
  await callOk(owner, "views_create", { name: "Mine", object, personal: true });
  const ownersViews = await seenBy(owner);
  const othersViews = await seenBy(other);
  assert.ok(ownersViews.includes("Mine"), "its maker sees a personal view");
  assert.ok(!othersViews.includes("Mine"), "no one else does");
  await callOk(owner, "views_delete", { object, view: "Mine" });
  const order = await seenBy(owner);
  const reordered = ["Pipeline", ...order.filter((name) => name !== "Pipeline")];
  await callOk(owner, "views_reorder", { object, views: reordered });
  assert.deepEqual(await seenBy(other), reordered, "everyone sees the views' new order");
  await callFails(
    owner,
    "views_reorder",
    { object, views: reordered.slice(1) },
    /Name every view/u,
  );
  return "Pipeline";
};

/** 2.3: an object with fields of every kind the agent may need, its label, its views. */
const buildSchema = async (owner: Agent, other: Agent): Promise<MadeSchema> => {
  const { object } = objectOf.parse(
    await callOk(owner, "objects_create", {
      labelPlural: "E2E projects",
      labelSingular: "E2E project",
    }),
  );
  const field = async (args: JsonObject) =>
    attributeOf.parse(await callOk(owner, "attributes_create", { object: object.slug, ...args }))
      .attribute.slug;
  // A new object comes with its label field, Name (`name`).
  await field({ label: "Notes", type: "long_text" });
  await field({
    config: {
      options: [
        { label: "Lead", value: "lead" },
        { label: "Won", value: "won" },
      ],
    },
    label: "Stage",
    type: "select",
  });
  await field({ label: "Budget", type: "number" });
  await field({
    config: { reference: { targetObject: "companies" } },
    label: "Company",
    type: "record_reference",
  });
  await field({
    config: { ai: { prompt: "How many people work at {{name}}?" } },
    label: "Headcount",
    type: "number",
  });
  await callOk(owner, "objects_list");
  await callOk(owner, "objects_update", { labelAttribute: "Name", object: object.slug });
  // A config patch: the AI prompt changes, the type stays.
  await callOk(owner, "attributes_update", {
    attribute: "Headcount",
    config: { ai: { prompt: "How many employees does {{name}} have?" } },
    object: object.slug,
  });
  await callOk(owner, "attributes_update", {
    attribute: "budget",
    isHidden: true,
    object: object.slug,
  });
  const described = presentedObjectOf.parse(
    await callOk(owner, "objects_get", { object: object.slug }),
  );
  const headcount = JSON.stringify(
    described.attributes.find((attribute) => attribute.slug === "headcount"),
  );
  assert.match(headcount, /"type":"number"/u, "a prompt patch keeps the type");
  assert.match(headcount, /employees/u, "and changes the prompt");
  await callOk(owner, "attributes_reorder", {
    attributes: described.attributes.map((attribute) => attribute.slug).toReversed(),
    object: object.slug,
  });
  const { view } = viewOf.parse(
    await callOk(owner, "views_create", {
      config: {
        columns: [{ attributeId: "name" }, { attributeId: "stage" }],
        filter: { conditions: [{ attributeId: "stage", operator: "eq", value: "won" }] },
      },
      name: "Won projects",
      object: object.slug,
    }),
  );
  // A filter patch: the join changes, the conditions and columns stay.
  await callOk(owner, "views_update", {
    config: { filter: { join: "or" } },
    object: object.slug,
    view: "Won projects",
  });
  const after = presentedObjectOf.parse(
    await callOk(owner, "objects_get", { object: object.slug }),
  );
  const config = JSON.stringify(after.views.find((candidate) => candidate.id === view.id)?.config);
  assert.match(config, /"join":"or"/u, "the view's filter join changed");
  assert.match(config, /"stage"/u, "its condition stayed");
  assert.match(config, /"name"/u, "and so did its columns");
  const board = await arrangeViews(owner, other, object.slug);
  return { board, object: object.slug, view: "Won projects" };
};

const presentedLayoutOf = z.object({
  revisions: z.object({ everyone: z.number(), me: z.number() }),
  slots: z.record(
    z.string(),
    z.array(z.object({ hiddenBy: z.string().optional(), id: z.string(), options: z.json() })),
  ),
  surface: z.string(),
});
type PresentedLayout = z.output<typeof presentedLayoutOf>;
const historyOf = z.object({
  revisions: z.array(z.object({ actor: z.object({ name: z.string() }) })),
});
const objectListOf = z.object({ objects: z.array(z.object({ slug: z.string() }).loose()) });

const FIELDS_SECTION = "core-record/fields";
const RELATED_SECTION = "core-record/related";
const ACTIVITY_SECTION = "core-record/activity";
const SETTINGS_SECTION = "core-nav/settings";

const idsIn = (layout: PresentedLayout, slot: string) =>
  layout.slots[slot]?.map((section) => section.id);

const sectionIn = (layout: PresentedLayout, slot: string, id: string) =>
  layout.slots[slot]?.find((section) => section.id === id);

/** The layout a layout tool answers with. */
const layoutFrom = async (agent: Agent, tool: string, args: JsonObject) =>
  presentedLayoutOf.parse(await callOk(agent, tool, args));

/**
 * 2.3b: page layouts and the object order. The record page of the object just made: a change for
 * everyone, a write over a stale revision refused, a change only its person gets, the history, a
 * reset and the restore that undoes it. Then a sidebar section hidden for one person, and the
 * objects in reverse order and back.
 */
const customizeLayouts = async (owner: Agent, made: MadeSchema, leg: McpLeg) => {
  const page = { object: made.object, surface: "record" };
  const fresh = await layoutFrom(owner, "layouts_get", page);
  assert.deepEqual(fresh.revisions, { everyone: 0, me: 0 }, "an untouched page has no revisions");
  assert.deepEqual(idsIn(fresh, "record.aside"), [FIELDS_SECTION, RELATED_SECTION]);
  assert.deepEqual(idsIn(fresh, "record.tabs"), [ACTIVITY_SECTION]);

  const forEveryone: JsonObject = {
    ...page,
    audience: "everyone",
    ops: [
      { id: RELATED_SECTION, op: "hide" },
      { after: FIELDS_SECTION, id: ACTIVITY_SECTION, op: "move", slot: "record.aside" },
    ],
    revision: 0,
  };
  const changed = await layoutFrom(owner, "layouts_update", forEveryone);
  assert.equal(sectionIn(changed, "record.aside", RELATED_SECTION)?.hiddenBy, "everyone");
  assert.deepEqual(idsIn(changed, "record.aside"), [
    FIELDS_SECTION,
    ACTIVITY_SECTION,
    RELATED_SECTION,
  ]);
  assert.deepEqual(idsIn(changed, "record.tabs"), [], "the only tab moved to the aside");

  await callFails(owner, "layouts_update", forEveryone, /changed since it was read/u);

  const attributes = ["name", "stage"];
  const mine = await layoutFrom(owner, "layouts_update", {
    ...page,
    audience: "me",
    ops: [{ id: FIELDS_SECTION, op: "configure", options: { attributes } }],
    revision: 0,
  });
  assert.deepEqual(
    sectionIn(mine, "record.aside", FIELDS_SECTION)?.options,
    { attributes },
    "options read back by slug",
  );
  const theirs = await layoutFrom(leg.adminKey.agent, "layouts_get", page);
  assert.deepEqual(
    sectionIn(theirs, "record.aside", FIELDS_SECTION)?.options,
    { attributes: [] },
    "a change for me stays with its person",
  );
  assert.equal(
    sectionIn(theirs, "record.aside", RELATED_SECTION)?.hiddenBy,
    "everyone",
    "a change for everyone doesn't",
  );

  const history = historyOf.parse(
    await callOk(owner, "layouts_history", { ...page, audience: "everyone" }),
  );
  assert.deepEqual(
    history.revisions.map((revision) => revision.actor.name),
    ["K_owner"],
    "one version, by the key: the refused write left none",
  );

  const reset = await layoutFrom(owner, "layouts_update", {
    ...page,
    audience: "everyone",
    ops: [{ op: "reset" }],
    revision: 1,
  });
  assert.equal(reset.revisions.everyone, 2, "a reset is a new version");
  assert.equal(sectionIn(reset, "record.aside", RELATED_SECTION)?.hiddenBy, undefined);
  const restored = await layoutFrom(owner, "layouts_restore", {
    ...page,
    audience: "everyone",
    revision: 2,
    to: 1,
  });
  assert.equal(restored.revisions.everyone, 3, "a restore is one too");
  assert.equal(sectionIn(restored, "record.aside", RELATED_SECTION)?.hiddenBy, "everyone");

  const sidebar = await layoutFrom(owner, "layouts_update", {
    audience: "me",
    ops: [{ id: SETTINGS_SECTION, op: "hide" }],
    revision: 0,
    surface: "shell",
  });
  assert.equal(sectionIn(sidebar, "shell.sidebar", SETTINGS_SECTION)?.hiddenBy, "me");

  const listed = objectListOf.parse(await callOk(owner, "objects_list"));
  const order = listed.objects.map((object) => object.slug);
  await callOk(owner, "objects_reorder", { objects: order.toReversed() });
  const reversed = objectListOf.parse(await callOk(owner, "objects_list"));
  assert.deepEqual(
    reversed.objects.map((object) => object.slug),
    order.toReversed(),
    "objects_list follows the order",
  );
  await callOk(owner, "objects_reorder", { objects: order });
  const back = objectListOf.parse(await callOk(owner, "objects_list"));
  assert.deepEqual(
    back.objects.map((object) => object.slug),
    order,
    "and goes back with it",
  );
};

/** 2.4: records, from a batch create to a comment. Returns the records made. */
const workWithRecords = async (owner: Agent, object: string, workspace: string) => {
  const created = createdManyOf.parse(
    await callOk(owner, "records_create", {
      object,
      records: [
        { values: { budget: 10, name: "Alpha", notes: "Kick-off in May.", stage: "lead" } },
        { values: { name: "Beta", stage: "won" } },
      ],
    }),
  );
  assert.equal(created.count, 2, "one call creates both records");
  const [alpha, beta] = created.records;
  assert.ok(alpha && beta);
  const wonColumn = recordListOf.parse(
    await callOk(owner, "records_list", { group: { attributeId: "stage", value: "won" }, object }),
  );
  assert.deepEqual(
    wonColumn.records.map((record) => record.label),
    ["Beta"],
    "a board's Won column lists the won project",
  );
  const [company] = recordListOf.parse(
    await callOk(owner, "records_list", { limit: 1, object: "companies" }),
  ).records;
  assert.ok(company, "the workspace has sample companies");
  const updated = writtenOneOf.parse(
    await callOk(owner, "records_update", {
      object,
      recordId: alpha.id,
      values: { company: company.id },
    }),
  );
  assert.equal(updated.record.id, alpha.id);
  await callOk(owner, "records_update_many", {
    object,
    updates: [
      { recordId: alpha.id, values: { stage: "won" } },
      { recordId: beta.id, values: { stage: "lead" } },
    ],
  });
  const found = searchOf.parse(await callOk(owner, "records_search", { object, query: "Alpha" }));
  assert.ok(
    found.results.some((result) => result.id === alpha.id),
    `search finds Alpha: ${JSON.stringify(found)}`,
  );
  const won = recordListOf.parse(
    await callOk(owner, "records_list", {
      filter: { conditions: [{ attributeId: "stage", operator: "eq", value: "won" }] },
      object,
    }),
  );
  assert.deepEqual(
    won.records.map((record) => record.label),
    ["Alpha"],
    "a filter by slug finds the won project",
  );
  const read = writtenOneOf.parse(
    await callOk(owner, "records_get", { object, recordId: alpha.id }),
  );
  assert.ok(read.record.url.startsWith("http"), "records come with an absolute link");
  assert.ok(
    read.record.url.includes(`/${workspace}/objects/`),
    `the link opens the record in its workspace: ${read.record.url}`,
  );
  eventsOf.parse(await callOk(owner, "records_events", { object, recordId: alpha.id }));
  const recent = activityOf.parse(await callOk(owner, "records_activity"));
  assert.ok(
    recent.activity.some((entry) => entry.recordId === alpha.id),
    `the workspace's activity lists Alpha's changes: ${JSON.stringify(recent)}`,
  );
  const related = relatedOf.parse(
    await callOk(owner, "records_related", { object: "companies", recordId: company.id }),
  );
  assert.ok(
    related.related.some((group) => group.records.some((record) => record.id === alpha.id)),
    "the company lists Alpha as related",
  );
  await callOk(owner, "records_comment", {
    message: "Checked by the MCP e2e.",
    object,
    recordId: alpha.id,
  });
  return [alpha.id, beta.id];
};

/** 2.5: plugins on and off, their settings and secrets, and an action. */
const runPlugins = async (owner: Agent, object: string) => {
  await callOk(owner, "plugins_set_enabled", { enabled: false, pluginId: "web-search" });
  await callOk(owner, "plugins_set_enabled", { enabled: true, pluginId: "web-search" });
  await callFails(
    owner,
    "plugins_set_enabled",
    { enabled: false, pluginId: "core-views" },
    /built in/iu,
  );
  await callOk(owner, "plugins_set_enabled", { enabled: false, pluginId: "kanban" });
  const offViews = listedViewsOf.parse(await callOk(owner, "objects_get", { object })).views;
  assert.equal(
    offViews.find((view) => view.name === "Pipeline")?.typeState,
    "plugin_off",
    "with Board views off, the board says so",
  );
  await callOk(owner, "plugins_set_enabled", { enabled: true, pluginId: "kanban" });
  await callFails(
    owner,
    "plugins_update_settings",
    { pluginId: "web-search", settings: { maxResults: 2.5 } },
    /Max results/u,
  );
  await callOk(owner, "plugins_update_settings", {
    pluginId: "copilot-instructions",
    settings: { instructions: "Projects are tracked in E2E projects." },
  });
  await callFails(
    owner,
    "plugins_set_secrets",
    { pluginId: "web-search", secrets: { exaApiKey: "exa-e2e-dummy" } },
    /has no secret/u,
  );
  await callFails(
    owner,
    "plugins_run_action",
    { actionId: "find-records", input: {}, pluginId: "web-search", target: { object } },
    /has no action/u,
  );
};

/** 2.7: invitations, roles and a removal, by email. */
const manageTeam = async (owner: Agent, leg: McpLeg, invitee: string) => {
  const first = invitationOf.parse(
    await callOk(owner, "workspace_invite", { email: invitee, role: "member" }),
  );
  assert.ok(first.invitation.url.endsWith(`/invite/${first.invitation.id}`), "the link");
  invitationOf.parse(await callOk(owner, "workspace_invite", { email: invitee, role: "member" }));
  const { invitations } = invitationsOf.parse(await callOk(owner, "workspace_invitations"));
  const pending = invitations.filter((invitation) => invitation.email === invitee);
  assert.equal(pending.length, 1, "inviting again renews the one invitation");
  assert.match(pending[0]?.url ?? "", /\/invite\//u, "with its link");
  await callOk(owner, "workspace_revoke_invitation", { email: invitee });
  const promoted = memberOf.parse(
    await callOk(owner, "workspace_update_member_role", { email: leg.member.email, role: "admin" }),
  );
  assert.equal(promoted.member.role, "admin");
  await callOk(owner, "workspace_update_member_role", { email: leg.member.email, role: "member" });
  await callOk(owner, "workspace_remove_member", { email: leg.spare.email });
  const { members } = membersOf.parse(await callOk(owner, "workspace_members"));
  assert.ok(!members.some((member) => member.email === leg.spare.email), "the spare is gone");
};

/** 2.8: a key a key issues acts with its own scope, and goes with its issuer. */
const manageKeys = async (leg: McpLeg) => {
  const { issuerKey, ownerKey } = leg;
  const child = keyTokenOf.parse(
    await callOk(issuerKey.agent, "api_keys_create", { name: "Minted by K_issuer", scope: "read" }),
  );
  const childAgent = await connectAgent(leg.origin, "key minted by K_issuer", {
    bearer: child.token,
  });
  await callOk(childAgent, "records_list", { limit: 1, object: "companies" });
  await callFails(
    childAgent,
    "records_create",
    { object: "companies", records: [{ values: { name: "Nope" } }] },
    /\(write\)/u,
  );
  await childAgent.close();
  const { apiKeys } = keysOf.parse(await callOk(ownerKey.agent, "api_keys_list"));
  const listed = apiKeys.find((key) => key.id === child.apiKey.id);
  assert.equal(listed?.issuedByName, "K_issuer", "the list says which key issued it");
  await callOk(ownerKey.agent, "api_keys_revoke", { key: "K_issuer" });
  assert.equal(await mcpStatus(leg.origin, issuerKey.token), 401, "K_issuer is revoked");
  assert.equal(await mcpStatus(leg.origin, child.token), 401, "and so is the key it issued");
};

/** 2.10: everything the scenario made, deleted in reverse. */
const deleteWhatWasMade = async (owner: Agent, made: MadeSchema, records: string[]) => {
  await callOk(owner, "records_delete", { object: made.object, recordIds: records });
  await callOk(owner, "views_delete", { object: made.object, view: made.view });
  await callOk(owner, "views_delete", { object: made.object, view: made.board });
  await callOk(owner, "attributes_delete", { attribute: "budget", object: made.object });
  await callOk(owner, "objects_delete", { object: made.object });
  await callOk(owner, "data_sources_delete", { dataSource: SOURCE });
};

/** Step 2 of the MCP leg, up to the deletes (the leaves and the workspace's deletion come last). */
export const runScenario = async (leg: McpLeg, invitee: string) => {
  const owner = leg.ownerKey.agent;
  console.log("  read the workspace");
  await readTheWorkspace(owner);
  console.log("  connect a data source");
  await connectDataSource(owner, leg.defaultKey.agent);
  console.log("  build a schema");
  const made = await buildSchema(owner, leg.adminKey.agent);
  console.log("  customize layouts and the object order");
  await customizeLayouts(owner, made, leg);
  console.log("  work with records");
  const records = await workWithRecords(owner, made.object, leg.workspace.slug);
  console.log("  use plugins");
  await runPlugins(owner, made.object);
  console.log("  manage the team");
  await manageTeam(owner, leg, invitee);
  console.log("  manage keys");
  await manageKeys(leg);
  console.log("  rename the workspace");
  await callOk(owner, "workspace_rename", { name: `${leg.workspace.name} (renamed)` });
  await callOk(owner, "workspace_rename", { name: leg.workspace.name });
  console.log("  delete what was made");
  await deleteWhatWasMade(owner, made, records);
};

/** The tools that need more than `scope`. */
const toolsAbove = (scope: Scope) => {
  const within = new Set(expectedTools("owner", scope));
  return new Set(expectedTools("owner", "admin").filter((name) => !within.has(name)));
};

/**
 * The negatives: the default key sees no admin tool, the read key no write one, and `/api/v1`
 * names the scope each lacks; the operations only people do are on no list and refused with their
 * reason; demoting the admin takes K_admin's admin tools away at once, and promoting them back
 * restores them.
 */
export const runNegatives = async (leg: McpLeg, everyAgent: readonly Agent[]) => {
  const defaults = leg.defaultKey.agent;
  const adminTools = toolsAbove("write");
  assert.ok(adminTools.has("workspace_rename"));
  const defaultTools = await defaults.toolNames();
  assert.ok(!defaultTools.some((name) => adminTools.has(name)), "K_default lists no admin tool");
  const refused = await defaults.call("workspace_rename", { name: "Nope" });
  assert.ok(refused.isError, "an unlisted tool is a tool error");
  const viaV1 = await v1(leg.origin, leg.defaultKey.token, "workspace/rename", { name: "Nope" });
  assert.equal(viaV1.status, 403);
  assert.match(viaV1.error?.message ?? "", /^This key doesn't have the Admin scope \(admin\)\./u);

  const writeTools = toolsAbove("read");
  assert.ok(writeTools.has("records_create"));
  const readTools = await leg.readKey.agent.toolNames();
  assert.ok(!readTools.some((name) => writeTools.has(name)), "K_read lists no write tool");
  const readWrites = await v1(leg.origin, leg.readKey.token, "records/create", {
    object: "companies",
    records: [{ values: { name: "Nope" } }],
  });
  assert.equal(readWrites.status, 403);
  assert.match(
    readWrites.error?.message ?? "",
    /^This key doesn't have the Write scope \(write\)\./u,
  );

  const listed = new Set<string>();
  for (const agent of everyAgent) {
    for (const name of await agent.toolNames()) {
      listed.add(name);
    }
  }
  for (const operation of excludedOperations()) {
    assert.ok(!listed.has(toolNameOf(operation.path)), `${operation.path.join(".")} is no tool`);
    const answer = await v1(leg.origin, leg.ownerKey.token, operation.path.join("/"), {});
    assert.equal(answer.status, 403, `${operation.path.join(".")} refuses a key`);
    assert.equal(answer.error?.message, operation.access.reason, "with its reason");
  }

  await rpcOk(
    leg.owner,
    "workspace/updateMemberRole",
    { email: leg.admin.email, role: "member" },
    memberOf,
    leg.workspace.slug,
  );
  const demoted = await leg.adminKey.agent.toolNames();
  assert.deepEqual(demoted, expectedTools("member", leg.adminKey.scope), "demoted: member tools");
  assert.equal(demoted.length, 39);
  await rpcOk(
    leg.owner,
    "workspace/updateMemberRole",
    { email: leg.admin.email, role: "admin" },
    memberOf,
    leg.workspace.slug,
  );
  assert.deepEqual(
    await leg.adminKey.agent.toolNames(),
    expectedTools("admin", leg.adminKey.scope),
    "promoted back: what was granted",
  );
};

/** Step 11: the last owner can't leave, the admin's key leaves, the workspace is deleted. */
export const leaveAndDelete = async (leg: McpLeg) => {
  await callFails(leg.ownerKey.agent, "workspace_leave", {}, /owner/iu);
  await callOk(leg.adminKey.agent, "workspace_leave");
  assert.equal(await mcpStatus(leg.origin, leg.adminKey.token), 401, "K_admin left with its admin");
  await callFails(
    leg.ownerKey.agent,
    "workspace_delete",
    { confirmName: `${leg.workspace.name} (not quite)` },
    /name/iu,
  );
  await callOk(leg.ownerKey.agent, "workspace_delete", { confirmName: leg.workspace.name });
  assert.equal(await mcpStatus(leg.origin, leg.ownerKey.token), 401, "K_owner went with it");
};
