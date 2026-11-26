import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

import type { Scope } from "@repo/contract/access";
import { agentModelsSchema } from "@repo/contract/ai/ai-schema";
import { BRIDGE_PROTOCOL, BRIDGE_PROTOCOL_HEADER } from "@repo/contract/bridge/bridge-protocol";
import {
  bridgeClaimSchema,
  bridgeSchema,
  pairedBridgeSchema,
  pairingCodeOfKey,
} from "@repo/contract/bridge/bridge-schema";
import { emailDeliverySchema } from "@repo/contract/email-delivery";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { writeRefusalSchema } from "@repo/contract/object/object-schema";
import { pluginStatusSchema } from "@repo/contract/plugin/plugin-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { agentToolsFor } from "@repo/service/agent-tools/registry";
import { z } from "zod";

import type { Agent } from "./agents";
import { callFails, callOk, connectAgent, mcpStatus, v1 } from "./agents";
import type { Approver } from "./approvals";
import { approve, callApproved, callApprovedFails, callHeld, revokeAllowances } from "./approvals";
import { e2eFetch } from "./client-address";
import type { Person } from "./people";
import { SCRATCH_SCHEMA, scratchConnection } from "./scratch-database";
import { keyTokenOf, listedViewsOf, membersOf, workspaceOf } from "./shapes";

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
  /** Removed by the owner's key in the members step. */
  spare: Person;
  workspace: { id: string; name: string; slug: string };
}

const approverOf = (leg: McpLeg) => ({
  person: leg.owner,
  workspace: leg.workspace.slug,
});

const KEY_ACTOR = { id: "key", name: "Key", kind: "api_key" } as const;

const expectedTools = (role: MemberRole, scope: Scope) =>
  agentToolsFor({ actor: KEY_ACTOR, role, scope })
    .map((tool) => tool.name)
    .toSorted();

const SOURCE = "E2E source";
const SOURCE_RENAMED = "E2E source (renamed)";

const viewOf = z.object({ view: z.object({ id: z.string() }) });
const recordRef = z.object({ id: z.string(), label: z.string().nullable(), url: z.string() });
const createdManyOf = z.object({ count: z.number(), records: z.array(recordRef) });

const writtenOneOf = z.object({
  record: recordRef.extend({ values: z.record(z.string(), z.unknown()) }),
});

const recordListOf = z.object({
  records: z.array(recordRef.extend({ values: z.record(z.string(), z.unknown()) })),
});

const searchOf = z.object({ results: z.array(recordRef) });

const seededOf = z.object({ activityIds: z.array(z.string()).length(1), created: z.number() });

const linkOf = z.object({ id: z.string(), status: z.string(), url: z.string() });
const publishedLinkOf = z.object({ activityIds: z.array(z.string()), link: linkOf });
const linksOf = z.object({ links: z.array(linkOf) });

const aggregateOf = z.object({
  groups: z.array(z.record(z.string(), z.unknown())),
  truncated: z.boolean(),
});

const checkedOf = z.object({
  dryRun: z.literal(true),
  failed: z.number(),
  inserted: z.number(),
  updated: z.number(),
});

const writtenImportOf = z.object({
  activityIds: z.array(z.string()),
  dryRun: z.literal(false),
  updated: z.number(),
});

const relatedOf = z.object({
  related: z.array(z.object({ object: z.string(), records: z.array(recordRef), via: z.string() })),
});

const entriesOf = z.object({ entries: z.array(z.record(z.string(), z.unknown())).min(1) });

const activityOf = z.object({
  entries: z.array(z.object({ recordId: z.string().optional() }).loose()),
});

const undoneOf = z.object({ activityIds: z.array(z.string()).min(1) });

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
    objectCount: z.number(),
    sample: z.object({ builtAt: z.string() }).nullable(),
  }),
});

const connectedSourceOf = z.object({
  dataSource: dataSourceOf.shape.dataSource.extend({
    health: z.object({ state: z.literal("ok") }),
  }),
});

const writeRefusalOf = z.object({
  object: z.object({ writeRefusal: writeRefusalSchema.nullable() }),
});

const describedField = z.object({ slug: z.string() }).loose();

const presentedObjectOf = z.object({
  fields: z.array(describedField),
  views: z.array(z.object({ config: z.unknown(), id: z.string() }).loose()),
});

const pluginOf = z.object({ plugin: z.object({ status: pluginStatusSchema, tier: z.string() }) });

const contributionsOf = z.object({
  plugin: z.object({
    contributions: z.array(
      z.object({ id: z.string(), kind: z.string(), options: z.json().optional() }).loose(),
    ),
  }),
});

const workspacePluginOf = z.object({
  plugin: z.object({ version: z.enum(["everyone", "mine", "mine_over_everyone"]) }),
});

const boardOptionsOf = z.object({
  properties: z.object({
    groupBy: z.object({ "x-dataembed-field": z.object({ types: z.array(z.string()) }) }),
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
  emailDelivery: emailDeliverySchema,
  invitation: z.object({ email: z.string(), id: z.string(), url: z.string() }),
});

const invitationsOf = z.object({
  invitations: z.array(
    z
      .object({
        email: z.string(),
        status: z.enum(["open", "expired"]),
        url: z.string().optional(),
      })
      .loose(),
  ),
});

const memberOf = z.object({ member: z.object({ email: z.string(), role: z.string() }) });
const leaveOf = z.object({ leave: z.object({ allowed: z.literal(false), reason: z.string() }) });

const keysOf = z.object({
  apiKeys: z.array(
    z
      .object({
        id: z.string(),
        issuedByName: z.string().nullable(),
        name: z.string(),
        status: z.string(),
      })
      .loose(),
  ),
});

const approvalsOf = z.object({
  approvals: z.array(z.object({ procedure: z.string(), status: z.string() }).loose()),
});

export const checkToolLists = async (keys: readonly KeyAgent[]) => {
  const listed = await Promise.all(keys.map(async (key) => await key.agent.toolNames()));

  for (const [index, key] of keys.entries()) {
    const names = listed[index] ?? [];
    assert.deepEqual(names, expectedTools(key.role, key.scope), `${key.agent.label}'s tools`);
    console.log(`  ${key.agent.label}: ${names.length} tools`);
  }
};

const readTheWorkspace = async (owner: Agent, reader: Agent) => {
  await callOk(owner, "workspaces_describe");
  workspaceOf.parse(await callOk(owner, "workspaces_get"));
  assert.deepEqual(
    await callOk(owner, "tools_call", { input: {}, name: "workspaces_get" }),
    await callOk(owner, "workspaces_get"),
    "tools_call runs an unlisted tool as its own name does",
  );
  await callOk(owner, "members_list");
  await callOk(owner, "plugins_list");
  await callOk(owner, "plugins_get", { pluginId: "web-search" });
  const coreViews = await callOk(owner, "plugins_get", { pluginId: "core-views" });
  const core = pluginOf.parse(coreViews);
  assert.deepEqual(
    core.plugin,
    { status: { byDefault: true, state: "enabled" }, tier: "core" },
    "a core plugin",
  );
  assert.ok(
    contributionsOf
      .parse(coreViews)
      .plugin.contributions.some((each) => each.kind === "viewTypes" && each.id === "table"),
    "the table is core-views' view type",
  );

  const [board] = contributionsOf.parse(await callOk(owner, "plugins_get", { pluginId: "kanban" }))
    .plugin.contributions;

  const boardOptions = boardOptionsOf.parse(board?.options);
  assert.deepEqual(boardOptions.properties.groupBy["x-dataembed-field"].types, ["select"]);
  assert.ok(boardOptions.required.includes("groupBy"), "a board needs its group-by field");
  await callOk(owner, "actions_list");
  assert.deepEqual(
    await callOk(reader, "actions_list"),
    { actions: [] },
    "a read key is offered no action it can't run",
  );
  await callOk(owner, "jobs_list");
  const noJob = { jobId: "00000000-0000-4000-8000-000000000000" };
  await callFails(owner, "jobs_get", noJob, /no such job/u);
  await callFails(owner, "jobs_cancel", noJob, /no such job/u);
};

const sqlResultOf = z.object({
  columns: z.array(z.object({ name: z.string(), type: z.string() })),
  rows: z.array(z.array(z.string().nullable())),
});

const savedQueryOf = z.object({
  activityIds: z.array(z.string()),
  query: z.object({ id: z.string(), overridesEveryone: z.boolean(), source: z.string() }),
});

const savedQueriesOf = z.object({
  queries: z.array(z.object({ id: z.string(), name: z.string(), source: z.string() })),
});

const deletedQueryOf = z.object({ activityIds: z.array(z.string()).min(1) });

const saveQueries = async (owner: Agent) => {
  const draft = {
    dataSource: SOURCE,
    name: "Accounts",
    sql: `select count(*) as accounts from ${SCRATCH_SCHEMA}.accounts`,
  };

  const mine = savedQueryOf.parse(await callOk(owner, "saved_queries_save", draft));
  assert.equal(mine.query.source, "me", "a save is the person's own");
  const { id } = mine.query;
  const ran = sqlResultOf.parse(await callOk(owner, "saved_queries_run", { query: "Accounts" }));

  assert.deepEqual(
    ran.columns.map((column) => column.name),
    ["accounts"],
  );

  const shared = savedQueryOf.parse(
    await callOk(owner, "saved_queries_save_for_everyone", { ...draft, id }),
  );

  assert.equal(shared.query.source, "everyone", "saved for everyone, it moves there");

  const own = savedQueryOf.parse(
    await callOk(owner, "saved_queries_save", { ...draft, id, name: "My accounts" }),
  );

  assert.equal(own.query.overridesEveryone, true, "a version of one's own over everyone's");
  deletedQueryOf.parse(await callOk(owner, "saved_queries_delete", { query: id }));

  const listed = savedQueriesOf.parse(await callOk(owner, "saved_queries_list"));
  assert.deepEqual(
    listed.queries.map((query) => [query.name, query.source]),
    [["Accounts", "everyone"]],
    "deleting one's own version shows everyone's again",
  );

  const deleted = deletedQueryOf.parse(
    await callOk(owner, "saved_queries_delete_for_everyone", { query: id }),
  );

  undoneOf.parse(await callOk(owner, "activity_undo", { activityIds: deleted.activityIds }));
  assert.equal(savedQueriesOf.parse(await callOk(owner, "saved_queries_list")).queries.length, 1);
  await callOk(owner, "saved_queries_delete_for_everyone", { query: id });
};

const schemaPreviewOf = z.object({
  refusal: z.string().nullable(),
  statements: z.array(z.string()),
});

const structureOf = z.object({
  constraints: z.array(
    z.object({
      references: z.object({ object: z.string().nullable() }).optional(),
      type: z.string(),
    }),
  ),
  indexes: z.array(z.object({ name: z.string() }).loose()),
});

const schemaAppliedOf = z.object({ fields: z.array(z.object({ label: z.string() }).loose()) });

const sqlExecutedOf = z.object({
  statements: z.array(z.object({ command: z.string(), rowCount: z.number().nullable() }).loose()),
});

const sqlPlanOf = z.object({ nodes: z.array(z.object({ nodeType: z.string() }).loose()).min(1) });

const keyedObjectOf = z.object({
  object: z.object({ keyColumns: z.array(z.string()).nullable() }),
});

const PRIORITY_COLUMN = {
  columns: [{ name: "priority", type: "number" }],
  target: { kind: "object", object: "projects" },
};

const sampleSchemasOf = z.object({ dataSource: z.object({ schemas: z.array(z.string()) }) });

const plannedCopyOf = z.object({
  refusal: z.string().nullable(),
  tables: z.array(z.object({ to: z.string() }).loose()),
});

const tableCopyOf = z.object({ copy: z.object({ id: z.string(), state: z.string() }).loose() });

const PRIORITY_INDEX: JsonObject = {
  object: "projects",
  ops: [
    { columns: ["priority"], op: "createIndex", where: "priority IS NOT NULL" },
    { expression: "priority >= 0", op: "addCheck" },
  ],
};

const connectDataSource = async (owner: Agent, defaults: Agent, approver: Approver) => {
  const sample = dataSourceOf.parse(await callOk(owner, "data_sources_connect_sample"));
  assert.ok(sample.dataSource.sample, "asking again answers the workspace's sample");
  const connection = scratchConnection();
  connectionTestOf.parse(await callOk(owner, "data_sources_test_connection", { connection }));

  const created = connectedSourceOf.parse(
    await callApproved(approver, owner, "data_sources_connect", {
      connection,
      name: SOURCE,
      schemas: [SCRATCH_SCHEMA],
    }),
  );

  assert.equal(created.dataSource.objectCount, 5, "each of its tables is an object");

  const refusalOf = async (object: string) =>
    writeRefusalOf.parse(await callOk(owner, "objects_get", { object })).object.writeRefusal
      ?.reason;

  assert.equal(await refusalOf("visits"), "no_key", "a table without a key says why it can't");
  const [latest] = approvalsOf.parse(await callOk(owner, "approvals_list")).approvals;
  assert.deepEqual(
    [latest?.procedure, latest?.status],
    ["dataSources.connect", "approved"],
    "the newest approval: the connection waited for the owner",
  );

  const keyed = keyedObjectOf.parse(
    await callApproved(approver, owner, "objects_set_key", {
      object: "visits",
      keyColumns: ["code"],
    }),
  );

  assert.deepEqual(keyed.object.keyColumns, ["code"], "a key, which can't be changed, waited too");
  assert.equal(await refusalOf("visits"), undefined, "keyed, its rows can be written");
  await callApproved(approver, owner, "data_sources_update_connection", {
    connection,
    dataSource: SOURCE,
  });
  connectionTestOf.parse(await callOk(owner, "data_sources_test", { dataSource: SOURCE }));
  await callOk(owner, "data_sources_sync", { dataSource: SOURCE });
  await callOk(owner, "data_sources_update", { dataSource: SOURCE, name: SOURCE_RENAMED });
  await callApproved(approver, owner, "data_sources_update_connection", {
    accessMode: "read_only",
    connection,
    dataSource: SOURCE_RENAMED,
    name: SOURCE,
  });
  assert.equal(await refusalOf("accounts"), "source_read_only");

  const contacts = structureOf.parse(
    await callOk(owner, "objects_structure", { object: "contacts" }),
  );

  assert.deepEqual(
    contacts.constraints.map((constraint) => [constraint.type, constraint.references?.object]),
    [
      ["primary_key", undefined],
      ["foreign_key", "accounts"],
    ],
    "a read-only source's structure reads too, each foreign key naming its target's object",
  );
  assert.deepEqual(
    contacts.indexes.map((index) => index.name),
    ["contacts_pkey"],
  );

  const counted = sqlResultOf.parse(
    await callOk(owner, "sql_query", {
      dataSource: SOURCE,
      sql: `select count(*) as accounts from ${SCRATCH_SCHEMA}.accounts`,
    }),
  );

  assert.deepEqual(
    counted.columns.map((column) => column.name),
    ["accounts"],
  );
  await callFails(
    owner,
    "sql_query",
    { dataSource: SOURCE, sql: `delete from ${SCRATCH_SCHEMA}.accounts` },
    /Only queries that read run here/u,
  );

  const plan = sqlPlanOf.parse(
    await callOk(owner, "sql_explain", {
      dataSource: SOURCE,
      sql: `delete from ${SCRATCH_SCHEMA}.accounts`,
    }),
  );

  assert.ok(plan.nodes.length > 0, "a plain plan of a write runs nothing, at read scope");
  await callApprovedFails(
    approver,
    owner,
    "sql_execute",
    { dataSource: SOURCE, sql: `delete from ${SCRATCH_SCHEMA}.accounts` },
    /is read-only/u,
  );
  await saveQueries(owner);
  const refused = schemaPreviewOf.parse(await callOk(owner, "schema_preview", PRIORITY_COLUMN));
  assert.match(refused.statements.join("\n"), /ADD COLUMN "priority" numeric/u);
  assert.match(
    refused.refusal ?? "",
    /Rows and schema/u,
    "a read-only source refuses schema changes",
  );
  await callApproved(approver, owner, "data_sources_update_connection", {
    accessMode: "schema_write",
    connection,
    dataSource: SOURCE,
  });

  const added = schemaAppliedOf.parse(
    await callApproved(approver, owner, "schema_change", PRIORITY_COLUMN),
  );

  assert.deepEqual(
    added.fields.map((field) => field.label),
    ["Priority"],
  );

  const indexed = schemaPreviewOf.parse(
    await callOk(owner, "schema_preview_alter", PRIORITY_INDEX),
  );

  assert.deepEqual(
    [indexed.refusal, indexed.statements.length],
    [null, 2],
    "a table change previews each op's statement",
  );
  assert.match(indexed.statements.join("\n"), /CREATE INDEX "projects_priority_idx"/u);
  await callApproved(approver, owner, "schema_alter", PRIORITY_INDEX);

  const projects = structureOf.parse(
    await callOk(owner, "objects_structure", { object: "projects" }),
  );

  assert.ok(
    projects.indexes.some((index) => index.name === "projects_priority_idx"),
    "the approved alter made its index",
  );
  assert.ok(
    projects.constraints.some((constraint) => constraint.type === "check"),
    "and its check",
  );

  const sampleSource = sampleSchemasOf.parse(
    await callOk(owner, "data_sources_get", { dataSource: sample.dataSource.id }),
  );

  const [sampleSchema] = sampleSource.dataSource.schemas;
  assert.ok(sampleSchema !== undefined && sampleSchema !== "", "the sample shows its schema");

  const copyInput = {
    dataSource: SOURCE,
    mode: "into_empty",
    select: { kind: "tables", objects: ["projects"] },
    target: sample.dataSource.id,
    targetSchema: sampleSchema,
  };

  const planned = plannedCopyOf.parse(await callOk(owner, "table_copies_plan", copyInput));
  assert.deepEqual(
    [planned.refusal, planned.tables.map((table) => table.to)],
    [null, [`${sampleSchema}.projects`]],
    "a copy plans its table into the sample's schema",
  );

  const started = tableCopyOf.parse(
    await callApproved(approver, owner, "table_copies_create", copyInput),
  );

  const followed = tableCopyOf.parse(
    await callOk(owner, "table_copies_get", { tableCopyId: started.copy.id }),
  );

  assert.ok(
    ["running", "succeeded"].includes(followed.copy.state),
    `the approved copy runs: ${followed.copy.state}`,
  );

  const executed = sqlExecutedOf.parse(
    await callApproved(approver, owner, "sql_execute", {
      dataSource: SOURCE,
      sql: `update ${SCRATCH_SCHEMA}.projects set priority = 1; select count(*) from ${SCRATCH_SCHEMA}.projects where priority = 1`,
    }),
  );

  assert.deepEqual(
    executed.statements.map(({ command }) => command),
    ["UPDATE", "SELECT"],
    "an approved script ran in one transaction, statement by statement",
  );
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

const buildSchema = async (owner: Agent, other: Agent) => {
  const object = "projects";
  await callOk(owner, "objects_list");
  await callOk(owner, "objects_update", { labelField: "name", object });
  await callOk(owner, "fields_update", {
    field: "headcount",
    config: { ai: { prompt: "How many people work at {{name}}?" } },
    object,
  });
  await callOk(owner, "fields_update", {
    field: "headcount",
    config: { ai: { prompt: "How many employees does {{name}} have?" } },
    object,
  });
  await callOk(owner, "fields_update", {
    field: "budget",
    hidden: true,
    object,
  });
  const described = presentedObjectOf.parse(await callOk(owner, "objects_get", { object }));

  const headcount = JSON.stringify(described.fields.find((field) => field.slug === "headcount"));

  assert.match(headcount, /"type":"number"/u, "a prompt patch keeps the type");
  assert.match(headcount, /employees/u, "and changes the prompt");
  await callOk(owner, "fields_reorder", {
    fields: described.fields.map((field) => field.slug).toReversed(),
    object,
  });

  const { view } = viewOf.parse(
    await callOk(owner, "views_create", {
      config: {
        columns: [{ field: "name" }, { field: "stage" }],
        filter: { conditions: [{ field: "stage", operator: "eq", value: "won" }] },
      },
      name: "Won projects",
      object,
    }),
  );

  await callOk(owner, "views_update", {
    config: { filter: { join: "or" } },
    object,
    view: "Won projects",
  });

  const configSeenBy = async (agent: Agent) => {
    const read = presentedObjectOf.parse(await callOk(agent, "objects_get", { object }));

    return JSON.stringify(read.views.find((candidate) => candidate.id === view.id)?.config);
  };

  const config = await configSeenBy(owner);
  assert.match(config, /"join":"or"/u, "the view's filter join changed");
  assert.match(config, /"stage"/u, "its condition stayed");
  assert.match(config, /"name"/u, "and so did its columns");
  assert.doesNotMatch(await configSeenBy(other), /"join":"or"/u, "for its person only");
  await callOk(owner, "views_save_for_everyone", { object, promote: true, view: "Won projects" });
  assert.match(await configSeenBy(other), /"join":"or"/u, "saved for everyone, everyone has it");
  const board = await arrangeViews(owner, other, object);

  return { board, object, view: "Won projects" } satisfies MadeSchema;
};

const presentedLayoutOf = z.object({
  customized: z.object({ everyone: z.boolean(), me: z.boolean() }),
  places: z.record(
    z.string(),
    z.array(z.object({ hiddenBy: z.string().optional(), id: z.string(), options: z.json() })),
  ),
  surface: z.string(),
});

type PresentedLayout = z.output<typeof presentedLayoutOf>;

const objectListOf = z.object({ objects: z.array(z.object({ slug: z.string() }).loose()) });

const FIELDS_SECTION = "core-record/fields";
const RELATED_SECTION = "core-record/related";
const ACTIVITY_SECTION = "core-record/activity";
const SETTINGS_SECTION = "core-nav/settings";

const idsIn = (layout: PresentedLayout, place: string) =>
  layout.places[place]?.map((section) => section.id);

const sectionIn = (layout: PresentedLayout, place: string, id: string) =>
  layout.places[place]?.find((section) => section.id === id);

const layoutFrom = async (agent: Agent, tool: string, args: JsonObject) =>
  presentedLayoutOf.parse(await callOk(agent, tool, args));

const customizeLayouts = async (owner: Agent, made: MadeSchema, leg: McpLeg) => {
  const page = { object: made.object, surface: "record" };
  const fresh = await layoutFrom(owner, "layouts_get", page);
  assert.deepEqual(fresh.customized, { everyone: false, me: false }, "an untouched page");
  assert.deepEqual(idsIn(fresh, "record.side"), [FIELDS_SECTION, RELATED_SECTION]);
  assert.deepEqual(idsIn(fresh, "record.tabs"), [ACTIVITY_SECTION]);

  const changed = await layoutFrom(owner, "layouts_save_for_everyone", {
    ...page,
    ops: [
      { id: RELATED_SECTION, op: "hide" },
      { after: FIELDS_SECTION, id: ACTIVITY_SECTION, op: "move", place: "record.side" },
    ],
  });

  assert.deepEqual(changed.customized, { everyone: true, me: false });
  assert.equal(sectionIn(changed, "record.side", RELATED_SECTION)?.hiddenBy, "everyone");
  assert.deepEqual(idsIn(changed, "record.side"), [
    FIELDS_SECTION,
    ACTIVITY_SECTION,
    RELATED_SECTION,
  ]);
  assert.deepEqual(idsIn(changed, "record.tabs"), [], "the only tab moved to the record sidebar");

  const fields = ["name", "stage"];

  const mine = await layoutFrom(owner, "layouts_update", {
    ...page,
    ops: [{ id: FIELDS_SECTION, op: "configure", options: { fields } }],
  });

  assert.deepEqual(
    sectionIn(mine, "record.side", FIELDS_SECTION)?.options,
    { fields },
    "options read back by slug",
  );

  const fieldsOf = async (agent: Agent) =>
    sectionIn(await layoutFrom(agent, "layouts_get", page), "record.side", FIELDS_SECTION)?.options;

  const theirs = await layoutFrom(leg.adminKey.agent, "layouts_get", page);
  assert.deepEqual(
    sectionIn(theirs, "record.side", FIELDS_SECTION)?.options,
    { fields: [] },
    "a change of one's own stays with its person",
  );
  assert.equal(
    sectionIn(theirs, "record.side", RELATED_SECTION)?.hiddenBy,
    "everyone",
    "a change for everyone doesn't",
  );

  const promoted = await layoutFrom(owner, "layouts_save_for_everyone", {
    ...page,
    promote: [FIELDS_SECTION],
  });

  assert.deepEqual(promoted.customized, { everyone: true, me: false }, "saved, it isn't mine");
  assert.deepEqual(
    await fieldsOf(leg.adminKey.agent),
    { fields },
    "saved for everyone, everyone gets it",
  );

  const reset = await layoutFrom(owner, "layouts_save_for_everyone", {
    ...page,
    ops: [{ op: "reset" }],
  });

  assert.deepEqual(reset.customized, { everyone: false, me: false });
  assert.equal(sectionIn(reset, "record.side", RELATED_SECTION)?.hiddenBy, undefined);
  assert.deepEqual(await fieldsOf(leg.adminKey.agent), { fields: [] }, "a reset is everyone's");

  const sidebar = await layoutFrom(owner, "layouts_update", {
    ops: [{ id: SETTINGS_SECTION, op: "hide" }],
    surface: "shell",
  });

  assert.equal(sectionIn(sidebar, "sidebar", SETTINGS_SECTION)?.hiddenBy, "me");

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
    await callOk(owner, "records_list", { group: { field: "stage", value: "won" }, object }),
  );

  assert.deepEqual(
    wonColumn.records.map((record) => record.label),
    ["Beta"],
    "a board's Won column lists the won project",
  );

  const [company] = recordListOf.parse(
    await callOk(owner, "records_list", { limit: 1, object: "accounts" }),
  ).records;

  assert.ok(company, "the scratch database has accounts");
  await callFails(
    owner,
    "records_list",
    { filters: { conditions: [] }, object: "accounts" },
    /Unrecognized key: "filters"\. It takes .*\bfilter\b/u,
  );

  const updated = writtenOneOf.parse(
    await callOk(owner, "records_update", {
      object,
      records: [{ recordId: alpha.id, values: { company: company.id } }],
    }),
  );

  assert.equal(updated.record.id, alpha.id);
  await callOk(owner, "records_update", {
    object,
    records: [
      { recordId: alpha.id, values: { stage: "won" } },
      { recordId: beta.id, values: { stage: "lead" } },
    ],
  });
  const found = searchOf.parse(await callOk(owner, "records_search", { object, query: "Alpha" }));
  assert.equal(
    found.results.find((result) => result.id === alpha.id)?.url,
    alpha.url,
    `search finds Alpha, with its link: ${JSON.stringify(found)}`,
  );

  const won = recordListOf.parse(
    await callOk(owner, "records_list", {
      filter: { conditions: [{ field: "stage", operator: "eq", value: "won" }] },
      object,
    }),
  );

  assert.deepEqual(
    won.records.map((record) => record.label),
    ["Alpha"],
    "a filter by slug finds the won project",
  );

  const atCompany = recordListOf.parse(
    await callOk(owner, "records_list", {
      filter: {
        conditions: [
          { field: "company", operator: "eq", related: "name", value: company.label ?? "" },
        ],
      },
      object,
    }),
  );

  assert.deepEqual(
    atCompany.records.map((record) => record.label),
    ["Alpha"],
    "a related field filters the projects by the account each points to",
  );

  const byStage = aggregateOf.parse(
    await callOk(owner, "records_aggregate", {
      groupBy: [{ field: "stage" }],
      measures: [{ fn: "count" }, { field: "budget", fn: "sum" }],
      object,
    }),
  );

  assert.deepEqual(
    new Map(byStage.groups.map((group) => [group.stage, [group.count, group.sum_budget]])),
    new Map([
      ["lead", [1, null]],
      ["won", [1, 10]],
    ]),
    "records_aggregate counts and totals the projects by stage",
  );

  const read = writtenOneOf.parse(
    await callOk(owner, "records_get", { object, recordId: alpha.id }),
  );

  assert.ok(read.record.url.startsWith("http"), "records come with an absolute link");
  assert.ok(
    read.record.url.includes(`/${workspace}/objects/`),
    `the link opens the record in its workspace: ${read.record.url}`,
  );
  entriesOf.parse(await callOk(owner, "activity_list", { object, recordId: alpha.id }));
  const recent = activityOf.parse(await callOk(owner, "activity_list"));
  assert.ok(
    recent.entries.some((entry) => entry.recordId === alpha.id),
    `the workspace's activity lists Alpha's changes: ${JSON.stringify(recent)}`,
  );

  const related = relatedOf.parse(
    await callOk(owner, "records_related", { object: "accounts", recordId: company.id }),
  );

  assert.ok(
    related.related.some((group) => group.records.some((record) => record.id === alpha.id)),
    "the account lists Alpha as related",
  );
  await callOk(owner, "activity_add_note", {
    message: "Checked by the MCP e2e.",
    object,
    recordId: alpha.id,
  });

  const edit = undoneOf.parse(
    await callOk(owner, "records_update", {
      object,
      records: [{ recordId: alpha.id, values: { notes: "Changed by the MCP e2e." } }],
    }),
  );

  undoneOf.parse(await callOk(owner, "activity_undo", { activityIds: edit.activityIds }));

  const restored = writtenOneOf.parse(
    await callOk(owner, "records_get", { object, recordId: alpha.id }),
  );

  assert.equal(restored.record.values.notes, "Kick-off in May.", "the undo puts the notes back");
  await callFails(owner, "activity_undo", { activityIds: edit.activityIds }, /undid it already/u);

  const importBeta = {
    match: ["name"],
    object,
    onConflict: "update",
    rows: [{ budget: 25, name: "Beta" }],
  };

  const checked = checkedOf.parse(
    await callOk(owner, "records_import", { ...importBeta, dryRun: true }),
  );

  assert.deepEqual(
    [checked.inserted, checked.updated, checked.failed],
    [0, 1, 0],
    "a dry run finds Beta by name, and writes nothing",
  );
  const imported = writtenImportOf.parse(await callOk(owner, "records_import", importBeta));
  assert.equal(imported.updated, 1, "the import updates Beta");
  undoneOf.parse(await callOk(owner, "activity_undo", { activityIds: imported.activityIds }));

  const unimported = writtenOneOf.parse(
    await callOk(owner, "records_get", { object, recordId: beta.id }),
  );

  assert.equal(unimported.record.values.budget ?? null, null, "the undo takes the budget back");

  const seeded = seededOf.parse(await callOk(owner, "records_seed", { count: 3, object }));
  assert.equal(seeded.created, 3, "a seed writes its count");

  const sqlListed = recordListOf.parse(
    await callOk(owner, "records_list", {
      filter: { conditions: [{ sql: "name = 'Alpha' OR name = 'Beta'" }], join: "and" },
      object,
    }),
  );

  assert.deepEqual(
    sqlListed.records.map((record) => record.id).toSorted(),
    [alpha.id, beta.id].toSorted(),
    "a SQL condition reads the records it holds for",
  );

  await callFails(
    owner,
    "records_list",
    { filter: { conditions: [{ sql: "true; DELETE FROM projects" }], join: "and" }, object },
    /one expression/u,
  );

  undoneOf.parse(await callOk(owner, "activity_undo", { activityIds: seeded.activityIds }));

  return [alpha.id, beta.id];
};

const workspacePluginShowing = (title: string, body: JsonObject) =>
  ({
    description: "Projects at a glance.",
    icon: "chart-line",
    id: "ws-e2e",
    name: "E2E board",
    panels: [
      { body, default: { order: 50 }, icon: "chart-line", id: "board", place: "home", title },
    ],
  }) satisfies JsonObject;

const workspacePlugin = (title: string) =>
  workspacePluginShowing(title, { kind: "spec", spec: { root: { text: title, type: "heading" } } });

const manifestSchemaOf = z.object({
  schema: z.object({ properties: z.object({ panels: z.object({}).loose() }).loose() }).loose(),
});

const refuseUnworkablePlugins = async (owner: Agent) => {
  manifestSchemaOf.parse(await callOk(owner, "plugins_manifest_schema"));

  const framed = workspacePluginShowing("Framed", {
    calls: ["records.list", "workspaces.delete"],
    html: "<p>Projects</p>",
    kind: "frame",
  });

  await callFails(
    owner,
    "plugins_create",
    { manifest: framed },
    /panels\[0\]\.body\.calls\[1\]: workspaces\.delete can't be undone/u,
  );

  const writesBound = workspacePluginShowing("Bound", {
    kind: "spec",
    spec: {
      data: { made: { input: { object: "companies" }, procedure: "records.create" } },
      root: { text: "Made", type: "heading" },
    },
  });

  const refusal = await callFails(
    owner,
    "plugins_create",
    { manifest: writesBound },
    /panels\[0\]\.body\.spec\.data\.made\.procedure: records\.create writes/u,
  );

  assert.match(refusal, /data\.made: No node shows made/u, "every problem, not the first");
};

const runWorkspacePlugins = async (owner: Agent, approver: Approver) => {
  const pluginId = "ws-e2e";
  await refuseUnworkablePlugins(owner);

  const made = workspacePluginOf.parse(
    await callOk(owner, "plugins_create", { manifest: workspacePlugin("Projects") }),
  );

  assert.equal(made.plugin.version, "mine", "a new plugin is its author's own");

  const saved = workspacePluginOf.parse(
    await callOk(owner, "plugins_save_for_everyone", { pluginId }),
  );

  assert.equal(saved.plugin.version, "everyone");

  const changed = workspacePluginOf.parse(
    await callOk(owner, "plugins_update", { manifest: workspacePlugin("My projects") }),
  );

  assert.equal(
    changed.plugin.version,
    "mine_over_everyone",
    "a change is the author's own over everyone's",
  );

  const reset = workspacePluginOf
    .extend({ kind: z.literal("reverted") })
    .parse(await callOk(owner, "plugins_reset", { pluginId }));

  assert.equal(reset.plugin.version, "everyone", "a reset shows everyone's again");
  await callFails(owner, "plugins_reset", { pluginId }, /none of your own to reset/u);
  z.object({ deleted: z.literal(true) }).parse(
    await callApproved(approver, owner, "plugins_delete", { pluginId }),
  );
};

const automationOf = z.object({
  automation: z.object({ id: z.string(), status: z.enum(["active", "paused"]) }),
});

const runAutomations = async (owner: Agent, object: string, approver: Approver) => {
  await callOk(owner, "mcp_servers_list");
  await callOk(owner, "ai_usage");

  const made = automationOf.parse(
    await callApproved(approver, owner, "automations_create", {
      name: "E2E watch",
      prompt: "Say which records were created.",
      trigger: { kind: "records", object, on: ["created"] },
    }),
  );

  const automationId = made.automation.id;
  await callOk(owner, "automations_list");
  await callOk(owner, "automations_get", { automationId });

  const paused = automationOf.parse(await callOk(owner, "automations_pause", { automationId }));
  assert.equal(paused.automation.status, "paused", "a pause is the agent's to make at once");

  const resumed = automationOf.parse(
    await callApproved(approver, owner, "automations_resume", { automationId }),
  );

  assert.equal(resumed.automation.status, "active");
  await callApproved(approver, owner, "automations_update", {
    automationId,
    trigger: { every: "week", kind: "schedule" },
  });
  z.object({ deleted: z.literal(true) }).parse(
    await callApproved(approver, owner, "automations_delete", { automationId }),
  );
};

const runPlugins = async (owner: Agent, object: string, approver: Approver) => {
  await runWorkspacePlugins(owner, approver);
  await callOk(owner, "plugins_set_enabled", { enabled: false, pluginId: "web-search" });
  await callOk(owner, "plugins_set_enabled", { enabled: true, pluginId: "web-search" });
  await callFails(
    owner,
    "plugins_set_enabled",
    { enabled: false, pluginId: "core-views" },
    /core plugin/iu,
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
    "actions_run",
    { actionId: "find-records", input: {}, pluginId: "web-search", target: { object } },
    /AI isn't available/u,
  );
  const models = agentModelsSchema.parse(await callOk(owner, "ai_models"));
  assert.deepEqual(models.models, []);
  assert.match(models.unavailable ?? "", /AI isn't available/u);
  await callFails(owner, "ai_set_model", { model: "openai/gpt-5.5" }, /AI isn't available/u);
  await callOk(owner, "ai_set_model", { model: null });
};

const manageMembers = async (owner: Agent, leg: McpLeg, invitee: string) => {
  const approver = approverOf(leg);

  const invite = async () =>
    invitationOf.parse(
      await callApproved(approver, owner, "invitations_create", { email: invitee, role: "member" }),
    );

  const first = await invite();
  assert.ok(
    first.invitation.url.endsWith(`/invite/${first.invitation.id}`),
    "approved, with its link",
  );
  const renewed = await invite();
  const { invitations } = invitationsOf.parse(await callOk(owner, "invitations_list"));
  const pending = invitations.filter((invitation) => invitation.email === invitee);
  assert.equal(pending.length, 1, "inviting again renews the one invitation");
  assert.equal(pending[0]?.status, "open");
  assert.ok(
    pending[0]?.url?.endsWith(`/invite/${renewed.invitation.id}`) === true,
    "with its link",
  );
  await callApproved(approver, owner, "invitations_revoke", { email: invitee });

  const promoted = memberOf.parse(
    await callApproved(approver, owner, "members_set_role", {
      email: leg.member.email,
      role: "admin",
    }),
  );

  assert.equal(promoted.member.role, "admin");
  await callApproved(approver, owner, "members_set_role", {
    email: leg.member.email,
    role: "member",
  });
  await callApproved(approver, owner, "members_remove", { email: leg.spare.email });
  const { members } = membersOf.parse(await callOk(owner, "members_list"));
  assert.ok(!members.some((member) => member.email === leg.spare.email), "the spare is gone");
};

const manageKeys = async (leg: McpLeg) => {
  const { issuerKey, ownerKey } = leg;
  const approver = approverOf(leg);

  const child = keyTokenOf.parse(
    await callApproved(approver, issuerKey.agent, "api_keys_create", {
      name: "Minted by K_issuer",
      scope: "read",
    }),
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

  const listed = async () => {
    const { apiKeys } = keysOf.parse(await callOk(ownerKey.agent, "api_keys_list"));
    const key = apiKeys.find((each) => each.id === child.apiKey.id);

    return [key?.issuedByName, key?.status];
  };

  assert.deepEqual(await listed(), ["K_issuer", "active"], "the list says which key issued it");
  await callApproved(approver, ownerKey.agent, "api_keys_revoke", { key: "K_issuer" });
  assert.equal(await mcpStatus(leg.origin, issuerKey.token), 401, "K_issuer is revoked");
  assert.equal(await mcpStatus(leg.origin, child.token), 401, "and so is the key it issued");
  assert.deepEqual(await listed(), ["K_issuer", "revoked"], "as the list says");
};

const SPEAKS_TODAY = { [BRIDGE_PROTOCOL_HEADER]: String(BRIDGE_PROTOCOL) };

const bridgeStatus = async (
  origin: string,
  token: string,
  headers: Record<string, string> = SPEAKS_TODAY,
) => {
  const response = await e2eFetch(`${origin}/api/bridge/status`, {
    headers: { ...headers, authorization: `Bearer ${token}` },
  });

  return response.status;
};

const pairingSecret = () => {
  const secret = randomBytes(32).toString("base64url");

  return { key: createHash("sha256").update(secret).digest("hex"), secret };
};

const claimWith = async (origin: string, secret: string) => {
  const claimed = await e2eFetch(`${origin}/api/bridge/pair`, {
    body: JSON.stringify({ code: secret }),
    headers: { ...SPEAKS_TODAY, "content-type": "application/json" },
    method: "POST",
  });

  assert.equal(claimed.status, 200, "the computer claims its pairing with the secret it kept");
  const { token } = bridgeClaimSchema.parse(await claimed.json());

  return token;
};

const manageBridges = async (leg: McpLeg) => {
  const owner = leg.ownerKey.agent;
  const approver = approverOf(leg);

  const computer = pairingSecret();

  const made = pairedBridgeSchema.parse(
    await callApproved(approver, owner, "bridges_create", {
      key: computer.key,
      name: "E2E laptop",
    }),
  );

  assert.equal(made.pairing.code, pairingCodeOfKey(computer.key), "the code its terminal shows");
  const token = await claimWith(leg.origin, computer.secret);
  assert.equal(await bridgeStatus(leg.origin, token), 200, "its credential works");

  const { bridges } = z
    .object({ bridges: z.array(bridgeSchema) })
    .parse(await callOk(owner, "bridges_list"));

  assert.deepEqual(
    bridges.find(({ id }) => id === made.bridge.id)?.status,
    { lastSeenAt: null, state: "offline" },
    "paired, never polled",
  );

  assert.equal(await bridgeStatus(leg.origin, token, {}), 426, "an older bridge is told to update");

  const again = pairingSecret();
  await callApproved(approver, owner, "bridges_pair", { bridge: "E2E laptop", key: again.key });
  assert.equal(await bridgeStatus(leg.origin, token), 401, "a new pairing ends the old credential");
  await claimWith(leg.origin, again.secret);

  await callApprovedFails(
    approver,
    owner,
    "data_sources_set_password",
    { dataSource: SOURCE, password: "never kept" },
    /is in the cloud: its password is changed with its connection/u,
  );

  const revoked = z
    .object({ bridge: bridgeSchema.nullable() })
    .parse(await callApproved(approver, owner, "bridges_revoke", { bridge: made.bridge.id }));

  assert.equal(revoked.bridge, null, "a bridge no data source uses is deleted");
};

const deleteWhatWasMade = async (
  owner: Agent,
  made: MadeSchema,
  records: string[],
  approver: Approver,
) => {
  await callApproved(approver, owner, "records_delete", {
    object: made.object,
    recordIds: records,
  });

  const published = publishedLinkOf.parse(
    await callApproved(approver, owner, "view_links_publish", {
      name: "E2E link",
      object: made.object,
      password: "a long password",
      view: made.view,
    }),
  );

  assert.match(published.link.url, /\/share\/[\w-]+$/u, "publishing answers the public url");
  const { links } = linksOf.parse(await callOk(owner, "view_links_list", { object: made.object }));
  assert.ok(links.some((link) => link.id === published.link.id && link.status === "active"));

  const revoked = publishedLinkOf.parse(
    await callOk(owner, "view_links_revoke", { viewLinkId: published.link.id }),
  );

  assert.equal(revoked.link.status, "revoked");
  undoneOf.parse(await callOk(owner, "activity_undo", { activityIds: revoked.activityIds }));
  await callOk(owner, "view_links_revoke", { viewLinkId: published.link.id });
  await callOk(owner, "views_delete", { object: made.object, view: made.view });
  await callOk(owner, "views_delete", { object: made.object, view: made.board });
  await callApprovedFails(
    approver,
    owner,
    "fields_delete",
    { field: "budget", object: made.object },
    /still in its table/u,
  );
  await callApproved(approver, owner, "data_sources_disconnect", { dataSource: SOURCE });
};

/** The MCP leg up to the deletes (the leaves and the workspace's deletion come last). */
export const runScenario = async (leg: McpLeg, invitee: string) => {
  const owner = leg.ownerKey.agent;
  const approver = approverOf(leg);
  console.log("  read the workspace");
  await readTheWorkspace(owner, leg.readKey.agent);
  console.log("  connect a data source");
  await connectDataSource(owner, leg.defaultKey.agent, approver);
  console.log("  build a schema");
  const made = await buildSchema(owner, leg.adminKey.agent);
  console.log("  customize layouts and the object order");
  await customizeLayouts(owner, made, leg);
  console.log("  work with records");
  const records = await workWithRecords(owner, made.object, leg.workspace.slug);
  console.log("  use plugins");
  await runPlugins(owner, made.object, approver);
  console.log("  automate");
  await runAutomations(owner, made.object, approver);
  console.log("  manage members");
  await manageMembers(owner, leg, invitee);
  console.log("  manage keys");
  await manageKeys(leg);
  console.log("  pair and revoke a bridge");
  await manageBridges(leg);
  console.log("  rename the workspace");
  await callApproved(approver, owner, "workspaces_set_name", {
    name: `${leg.workspace.name} (renamed)`,
  });
  const byAnAdmin: Approver = { person: leg.admin, workspace: leg.workspace.slug };

  const again = await callHeld(owner, "workspaces_set_name", {
    name: `${leg.workspace.name} (renamed again)`,
  });

  assert.equal(await approve(byAnAdmin, again, { always: true }), null, "always allowed, it ran");
  await callOk(owner, "workspaces_set_name", { name: leg.workspace.name });

  const [allowed] = approvalsOf.parse(
    await callOk(owner, "approvals_list", { status: "allowed" }),
  ).approvals;

  assert.equal(allowed?.procedure, "workspaces.setName", "the allowed call is recorded as allowed");
  assert.deepEqual(await revokeAllowances(byAnAdmin), ["workspaces.setName"]);
  console.log("  delete what was made");
  await deleteWhatWasMade(owner, made, records, approver);
};

/**
 * The one live call to `/api/v1`: a read key's write is refused for its scope. What tools each scope
 * lists, and the people-only refusals, are the unit tests' (`server.test.ts`, `api-key.test.ts`).
 */
export const runNegatives = async (leg: McpLeg) => {
  const readWrites = await v1(leg.origin, leg.readKey.token, "records/create", {
    object: "companies",
    records: [{ values: { name: "Nope" } }],
    workspace: leg.workspace.slug,
  });

  assert.equal(readWrites.status, 403);
  assert.match(
    readWrites.error?.message ?? "",
    /^This key doesn't have the Write scope \(write\)\./u,
  );
};

/** The last owner can't leave, the admin's key leaves, the workspace is deleted. */
export const leaveAndDelete = async (leg: McpLeg) => {
  const approver = approverOf(leg);
  const { leave } = leaveOf.parse(await callOk(leg.ownerKey.agent, "members_list"));
  assert.match(leave.reason, /only owner/u, "the members' read says why before an approval");
  await callApprovedFails(approver, leg.ownerKey.agent, "workspaces_leave", {}, /owner/iu);
  const left = await approve(approver, await callHeld(leg.adminKey.agent, "workspaces_leave"));
  assert.equal(left, null, `K_admin's leave, approved: ${left}`);
  assert.equal(await mcpStatus(leg.origin, leg.adminKey.token), 401, "K_admin left with its admin");
  await callApprovedFails(
    approver,
    leg.ownerKey.agent,
    "workspaces_delete",
    { confirmName: `${leg.workspace.name} (not quite)` },
    /name/iu,
  );

  const deleted = await approve(
    approver,
    await callHeld(leg.ownerKey.agent, "workspaces_delete", { confirmName: leg.workspace.name }),
  );

  assert.equal(deleted, null, `the workspace's deletion, approved: ${deleted}`);
  assert.equal(await mcpStatus(leg.origin, leg.ownerKey.token), 401, "K_owner went with it");
};
