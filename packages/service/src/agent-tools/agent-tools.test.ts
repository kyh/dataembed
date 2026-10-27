import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordWriteIntent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { createAttribute } from "../crm/attributes";
import { ensureWorkspace } from "../crm/bootstrap";
import { runBookkeeping } from "../crm/bookkeeping";
import { updatedPlan } from "../crm/bookkeeping-plan";
import { createPluginRegistry, getPluginRegistry } from "../plugins/registry";
import { hasCode } from "../plugins/testing";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { compactWarning, compactWritten, NOT_READ_BACK_NOTE } from "./compact";
import { COPILOT_AUTHENTICATOR, copilotWorkspace } from "./copilot-auth";
import { openObjectIndex } from "./object-index";
import { agentToolsFor, AGENT_TOOLS, findAgentTool } from "./registry";
import { agentActions } from "./describe-workspace";
import { actionRequiresApproval } from "./run-action";
import { agentToolErrorMessage } from "./tool-errors";

/**
 * The agent tools end to end on a fresh workspace (managed People/Companies/Deals with sample
 * rows): slugs in, compact JSON out, scopes enforced, writes attributed to the acting agent.
 * The test environment has no AI or search keys, so plugin actions report what they need.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const call = async (workspace: WorkspaceContext, name: string, input: JsonObject) => {
  const tool = findAgentTool(name);
  assert.ok(tool, `tool ${name}`);
  return jsonObjectSchema.parse(await tool.invoke(workspace, input));
};

const compactRecordSchema = z.object({
  cells: z.record(z.string(), z.string()).optional(),
  id: z.string(),
  label: z.string().nullable(),
  path: z.string().nullable(),
  values: z.record(z.string(), z.json()),
});
const pageSchema = z.object({
  nextCursor: z.string().nullable(),
  object: z.string(),
  records: z.array(compactRecordSchema),
  total: z.object({ count: z.number(), exact: z.boolean() }),
});
const describedSchema = z.object({
  actions: z
    .array(
      z.object({
        actionId: z.string(),
        input: z.record(z.string(), z.json()),
        objects: z.array(z.string()).optional(),
        pluginId: z.string(),
        target: z.string(),
      }),
    )
    .optional(),
  dataSources: z.array(
    z.object({ id: z.string(), kind: z.string(), objects: z.array(z.string()) }),
  ),
  filterOperators: z.record(z.string(), z.array(z.string())),
  objects: z.array(
    z.object({
      attributes: z.array(
        z.object({
          filter: z.string(),
          label: z.string(),
          options: z.array(z.string()).optional(),
          references: z.string().optional(),
          slug: z.string(),
          type: z.string(),
        }),
      ),
      labelAttribute: z.string().nullable(),
      slug: z.string(),
      views: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
  ),
});

const labels = (page: z.infer<typeof pageSchema>) => page.records.map((record) => record.label);

/** How often the probe plugin's readiness was checked. */
let probeStatusChecks = 0;

/** A plugin with one read-only action and one that changes things, and a counted status check. */
const probeRegistry = createPluginRegistry([
  definePluginServer(
    definePluginManifest({
      category: "productivity",
      defaultEnabled: true,
      description: "Approval probe.",
      icon: "flask-conical",
      id: "probe",
      name: "Probe",
      secrets: {},
      settings: {},
    }),
    (api) => {
      for (const [id, readOnly] of [
        ["look-up", true],
        ["change", false],
      ] as const) {
        api.actions.register({
          description: `Probe action ${id}.`,
          execute: () => Promise.resolve({ kind: "result" }),
          icon: "flask-conical",
          id,
          input: z.object({}),
          readOnly,
          target: "workspace",
          title: id,
        });
      }
      api.actions.register({
        description: "Probe action on records.",
        execute: () => Promise.resolve({ kind: "result" }),
        icon: "flask-conical",
        id: "tag",
        input: z.object({}),
        target: "records",
        title: "Tag",
      });
      api.status.check(() => {
        probeStatusChecks += 1;
        return Promise.resolve({ ready: true });
      });
    },
  ),
]);

describe("agent tools", { skip }, () => {
  let fixture: TestWorkspace;
  let copilot: WorkspaceContext;

  before(async () => {
    for (const key of ["EXA_API_KEY", "PARALLEL_API_KEY", "FIRECRAWL_API_KEY"]) {
      process.env[key] = "";
    }
    fixture = await createTestWorkspace("Dana");
    await ensureWorkspace(fixture.organizationId);
    copilot = copilotWorkspace({
      attributes: {
        organizationId: fixture.organizationId,
        threadId: "6f1c1a6e-7f0e-4c1e-9a43-1b2f0d6c9e11",
      },
      authenticator: COPILOT_AUTHENTICATOR,
      principalId: fixture.userId,
      principalType: "user",
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("names every tool once, in snake_case, with a scope and description", () => {
    const names = AGENT_TOOLS.map((tool) => tool.name);
    assert.deepEqual(names, [
      "describe_workspace",
      "query_records",
      "get_record",
      "create_record",
      "update_record",
      "delete_records",
      "list_actions",
      "run_action",
      "get_run",
    ]);
    for (const tool of AGENT_TOOLS) {
      assert.match(tool.name, /^[a-z]+(?:_[a-z]+)*$/u);
      assert.ok(tool.description.length > 40, tool.name);
      assert.equal(
        tool.effects.writes,
        !["describe", "query", "get", "list"].some((verb) => tool.name.startsWith(verb)),
      );
    }
  });

  test("describes objects, attributes, options, references and data sources", async () => {
    const described = describedSchema.parse(await call(copilot, "describe_workspace", {}));
    assert.deepEqual(
      described.objects.map((object) => object.slug),
      ["companies", "people", "deals"],
    );
    const companies = described.objects.find((object) => object.slug === "companies");
    assert.equal(companies?.labelAttribute, "name");
    const industry = companies?.attributes.find((attribute) => attribute.slug === "industry");
    assert.equal(industry?.filter, "select");
    assert.ok(industry?.options?.some((option) => option.startsWith("software")));
    const people = described.objects.find((object) => object.slug === "people");
    const company = people?.attributes.find((attribute) => attribute.slug === "company");
    assert.equal(company?.references, "companies");
    assert.ok(people?.views.length);
    assert.deepEqual(
      described.dataSources.map((source) => source.kind),
      ["managed"],
    );
    assert.deepEqual(described.filterOperators.boolean, ["eq", "ne"]);
    // Neither AI nor a search provider is configured: no plugin action is offered yet.
    assert.deepEqual(described.actions, []);
  });

  test("describes one object by any spelling, and lists ready actions with their schema", async () => {
    process.env.EXA_API_KEY = "exa-from-env";
    try {
      const described = describedSchema.parse(
        await call(copilot, "describe_workspace", { object: "Companies" }),
      );
      assert.deepEqual(
        described.objects.map((object) => object.slug),
        ["companies"],
      );
      const actions = described.actions?.map((action) => [
        `${action.pluginId}/${action.actionId}`,
        action.target,
        action.objects ?? null,
      ]);
      assert.deepEqual(actions, [
        ["web-search/web-search", "workspace", null],
        ["web-search/find-records", "object", ["companies"]],
      ]);
      const webSearch = described.actions?.[0];
      assert.equal(webSearch?.input.type, "object");
    } finally {
      process.env.EXA_API_KEY = "";
    }
  });

  test("queries by attribute slug with filters, search, sorts and paging", async () => {
    const software = pageSchema.parse(
      await call(copilot, "query_records", {
        filter: {
          conditions: [{ attribute: "industry", operator: "inArray", value: ["software"] }],
        },
        object: "companies",
      }),
    );
    assert.deepEqual(labels(software), ["Acme Corp"]);
    const [acme] = software.records;
    assert.equal(acme?.values.domain, "acme.example");
    assert.equal(acme?.path, `/objects/companies/${encodeURIComponent(acme?.id ?? "")}`);

    const big = pageSchema.parse(
      await call(copilot, "query_records", {
        filter: {
          conditions: [{ attribute: "Employees", operator: "gt", value: 100 }],
          join: "and",
        },
        object: "companies",
        sorts: [{ attribute: "employees", direction: "desc" }],
      }),
    );
    assert.deepEqual(labels(big), ["Globex", "Acme Corp"]);

    const first = pageSchema.parse(
      await call(copilot, "query_records", {
        attributes: ["email"],
        limit: 2,
        object: "people",
        sorts: [{ attribute: "name", direction: "asc" }],
      }),
    );
    assert.deepEqual(labels(first), ["Ava Patel", "Leo Okafor"]);
    assert.deepEqual(Object.keys(first.records[0]?.values ?? {}), ["email"]);
    assert.ok(first.nextCursor);
    const second = pageSchema.parse(
      await call(copilot, "query_records", {
        cursor: first.nextCursor,
        limit: 2,
        object: "people",
        sorts: [{ attribute: "name", direction: "asc" }],
      }),
    );
    assert.deepEqual(labels(second), ["Maya Rossi", "Noah Kim"]);

    const searched = pageSchema.parse(
      await call(copilot, "query_records", { object: "people", search: "rossi" }),
    );
    assert.deepEqual(labels(searched), ["Maya Rossi"]);
    // References come with the target's label.
    assert.deepEqual(searched.records[0]?.values.company, {
      id: z.object({ id: z.string() }).parse(searched.records[0]?.values.company).id,
      label: "Globex",
    });
  });

  test("explains unknown attributes and invalid filters", async () => {
    await assert.rejects(
      call(copilot, "query_records", {
        filter: { conditions: [{ attribute: "revenue", operator: "gt", value: "1" }] },
        object: "companies",
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.startsWith('Companies has no attribute "revenue". Its attributes: name,'),
    );
    await assert.rejects(
      call(copilot, "query_records", {
        filter: { conditions: [{ attribute: "industry", operator: "inArray", value: "software" }] },
        object: "companies",
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.includes("inArray takes a non-empty list"),
    );
    await assert.rejects(
      call(copilot, "query_records", { limit: 500, object: "companies" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.startsWith("Invalid input for query_records: limit"),
    );
    await assert.rejects(
      call(copilot, "query_records", { object: "planets" }),
      hasCode("NOT_FOUND"),
    );
  });

  test("creates, updates, reads and deletes a record as the copilot", async () => {
    const companies = pageSchema.parse(
      await call(copilot, "query_records", {
        filter: { conditions: [{ attribute: "name", operator: "eq", value: "Initech" }] },
        object: "companies",
      }),
    );
    const initech = companies.records[0]?.id ?? "";
    const created = z.object({ created: compactRecordSchema, object: z.literal("people") }).parse(
      await call(copilot, "create_record", {
        object: "people",
        values: {
          "Job title": "CFO",
          company: initech,
          email: "sam@initech.example",
          name: "Sam Lee",
        },
      }),
    );
    assert.equal(created.created.label, "Sam Lee");
    assert.equal(created.created.values.job_title, "CFO");

    const updated = z.object({ updated: compactRecordSchema }).parse(
      await call(copilot, "update_record", {
        object: "people",
        recordId: created.created.id,
        values: { job_title: "CEO" },
      }),
    );
    assert.equal(updated.updated.values.job_title, "CEO");

    const read = z
      .object({
        activity: z.array(
          z.object({
            actor: z.string(),
            changed: z.array(z.string()).optional(),
            kind: z.string(),
          }),
        ),
        record: compactRecordSchema,
        related: z.array(z.json()),
      })
      .parse(
        await call(copilot, "get_record", {
          include: ["activity", "related"],
          object: "people",
          recordId: created.created.id,
        }),
      );
    assert.deepEqual(read.record.values.company, { id: initech, label: "Initech" });
    assert.deepEqual(
      read.activity.map((event) => [event.kind, event.actor, event.changed?.toSorted() ?? null]),
      [
        ["updated", "Copilot (agent)", ["job_title"]],
        ["created", "Copilot (agent)", ["company", "email", "job_title", "name"]],
      ],
    );

    const company = z
      .object({
        related: z.array(
          z.object({
            object: z.string(),
            records: z.array(z.object({ label: z.string().nullable() })),
            via: z.string(),
          }),
        ),
      })
      .parse(
        await call(copilot, "get_record", {
          include: ["related"],
          object: "companies",
          recordId: initech,
        }),
      );
    const people = company.related.find((group) => group.object === "people");
    assert.equal(people?.via, "company");
    assert.deepEqual(people?.records.map((record) => record.label).toSorted(), [
      "Leo Okafor",
      "Sam Lee",
    ]);

    const deleted = await call(copilot, "delete_records", {
      object: "people",
      recordIds: [created.created.id, "00000000-0000-4000-8000-000000000000"],
    });
    assert.deepEqual(deleted, { deleted: 1, object: "people", requested: 2 });
    await assert.rejects(
      call(copilot, "get_record", { object: "people", recordId: created.created.id }),
      hasCode("NOT_FOUND"),
    );
  });

  test("get_record's activity names a value a later edit superseded apart from what changed", async () => {
    const index = await openObjectIndex(copilot, "people");
    const { attribute: summary } = await createAttribute(copilot, {
      config: { plugin: { prompt: "Sum up" } },
      label: "Summary",
      objectId: index.object.id,
      type: "ai-enrich/ai",
    });
    const created = z
      .object({ created: compactRecordSchema })
      .parse(
        await call(copilot, "create_record", { object: "people", values: { name: "Kim Park" } }),
      );
    const recordId = created.created.id;
    // A write that proved the record (its seq) before a later edit, and is recorded after it.
    const [taken] = await db.execute(
      sql`SELECT nextval('public.record_write_seq')::int AS seq, now()::text AS at`,
    );
    const seq = z.object({ at: z.string(), seq: z.number() }).parse(taken);
    await call(copilot, "update_record", {
      object: "people",
      recordId,
      values: { [summary.slug]: "Later" },
    });
    const late = await runBookkeeping(
      {
        ...updatedPlan(
          {
            actor: copilot.actor,
            key: ["id"],
            objectId: index.object.id,
            organizationId: fixture.organizationId,
            writeId: randomUUID(),
          },
          [
            {
              cells: [
                {
                  attributeId: summary.id,
                  error: null,
                  provenance: { actor: copilot.actor },
                  recordId,
                  status: "done",
                  value: "Earlier",
                },
              ],
              columns: [],
              recordId,
            },
          ],
          null,
        ),
        seq,
      },
      { budgetMs: 5000, label: "test" },
    );
    assert.equal(late.ok, true);
    const read = z
      .object({
        activity: z.array(
          z.object({
            changed: z.array(z.string()).optional(),
            kind: z.string(),
            superseded: z.array(z.string()).optional(),
          }),
        ),
      })
      .parse(
        await call(copilot, "get_record", { include: ["activity"], object: "people", recordId }),
      );
    assert.deepEqual(
      read.activity.map((event) => [event.kind, event.changed ?? null, event.superseded ?? null]),
      [
        ["updated", [summary.slug], null],
        ["updated", null, [summary.slug]],
        ["created", ["name"], null],
      ],
    );
  });

  test("a select value outside the options is refused with the accepted values", async () => {
    await assert.rejects(
      call(copilot, "create_record", { object: "deals", values: { name: "Big", stage: "Won" } }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.includes("Pick one of: lead (Lead), qualified (Qualified)") &&
        error.message.includes("won (Won)"),
    );
  });

  test("rejects values for unknown or read-only attributes", async () => {
    await assert.rejects(
      call(copilot, "create_record", { object: "people", values: { nickname: "Sam" } }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.includes('no attribute "nickname"'),
    );
    await assert.rejects(
      call(copilot, "create_record", {
        object: "people",
        values: { created_at: "2020-01-01T00:00:00Z", name: "Sam" },
      }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.endsWith("is read-only."),
    );
  });

  test("plugin actions say what they need, and refuse malformed targets", async () => {
    const listed = await call(copilot, "list_actions", { object: "companies" });
    assert.deepEqual(listed, { actions: [] });
    await assert.rejects(
      call(copilot, "run_action", {
        actionId: "web-search",
        input: { query: "dataembed" },
        pluginId: "web-search",
      }),
      (error: Error) =>
        hasCode("PRECONDITION_FAILED")(error) && error.message.startsWith("Add an Exa"),
    );
    await assert.rejects(
      call(copilot, "run_action", {
        actionId: "run-column",
        pluginId: "ai-enrich",
        target: { attribute: "name" },
      }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.includes("target.object"),
    );
    await assert.rejects(
      call(copilot, "run_action", { actionId: "nope", pluginId: "no-such-plugin" }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      call(copilot, "get_run", { runId: "00000000-0000-4000-8000-000000000000" }),
      hasCode("NOT_FOUND"),
    );
  });

  test("run_action asks for approval unless its action is read-only", async () => {
    const runActionTool = findAgentTool("run_action");
    assert.ok(runActionTool);
    const webSearch = getPluginRegistry().plugins.get("web-search")?.actions.get("web-search");
    assert.ok(webSearch);
    const approval = (input: JsonObject) => runActionTool.requiresApproval(copilot, input);
    assert.equal(
      await approval({ actionId: "web-search", pluginId: "web-search" }),
      !webSearch.readOnly,
    );
    assert.equal(await approval({ actionId: "run-column", pluginId: "ai-enrich" }), true);
    assert.equal(await approval({ actionId: "nope", pluginId: "no-such-plugin" }), true);
    assert.equal(await approval({ pluginId: 42 }), true);
    assert.equal(actionRequiresApproval(probeRegistry, "probe", "look-up"), false);
    assert.equal(actionRequiresApproval(probeRegistry, "probe", "change"), true);
    const query = findAgentTool("query_records");
    const create = findAgentTool("create_record");
    assert.equal(await query?.requiresApproval(copilot, { object: "companies" }), false);
    assert.equal(
      await create?.requiresApproval(copilot, { object: "companies", values: {} }),
      true,
    );
  });

  test("describe_workspace checks each plugin's readiness once for all objects", async () => {
    probeStatusChecks = 0;
    const actions = await agentActions(copilot, ["people", "companies", "deals"], {
      registry: probeRegistry,
    });
    assert.equal(probeStatusChecks, 1);
    assert.deepEqual(
      actions?.map((action) => [action.actionId, action.objects ?? null]),
      [
        ["look-up", null],
        ["change", null],
        ["tag", ["people", "companies", "deals"]],
      ],
    );
  });

  test("run_action refuses unknown target keys and attribute actions without one", async () => {
    await assert.rejects(
      call(copilot, "run_action", {
        actionId: "run-column",
        pluginId: "ai-enrich",
        target: { attributeId: "name", object: "companies" },
      }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.includes("attributeId"),
    );
    await assert.rejects(
      call(copilot, "run_action", {
        actionId: "run-column",
        pluginId: "ai-enrich",
        target: { object: "companies" },
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.endsWith(
          "runs on an attribute: pass target.attribute (its slug or id) with target.object.",
        ),
    );
  });

  test("date filter help says what relative dates match and points ranges to isBetween", async () => {
    const query = findAgentTool("query_records");
    assert.ok(query);
    const schema = JSON.stringify(z.toJSONSchema(query.inputSchema, { io: "input" }));
    assert.match(schema, /\\"-7 days\\" is the single day 7 days ago/u);
    assert.match(schema, /use isBetween with explicit dates/u);
    const described = await call(copilot, "describe_workspace", {});
    assert.match(String(described.dateFilters), /use isBetween with explicit dates/u);
    assert.match(findAgentTool("describe_workspace")?.description ?? "", /isBetween/u);
  });

  test("an API key gets the tools of its scopes, acting under its own name", async () => {
    const reader = createWorkspaceContext({
      actor: { id: "key-1", name: "Reporting script", type: "api_key" },
      organizationId: fixture.organizationId,
      scopes: ["records:read"],
    });
    assert.deepEqual(
      agentToolsFor(reader).map((tool) => tool.name),
      ["query_records", "get_record"],
    );
    const page = pageSchema.parse(await call(reader, "query_records", { object: "deals" }));
    assert.equal(page.records.length, 3);
    await assert.rejects(
      call(reader, "create_record", { object: "deals", values: { name: "Nope" } }),
      (error: Error) => hasCode("FORBIDDEN")(error) && error.message.includes('"records:write"'),
    );
    await assert.rejects(call(reader, "describe_workspace", {}), hasCode("FORBIDDEN"));

    const writer = createWorkspaceContext({
      actor: { id: "key-2", name: "Claude Code", type: "api_key" },
      organizationId: fixture.organizationId,
      scopes: ["records:read", "records:write"],
    });
    const created = z
      .object({ created: compactRecordSchema })
      .parse(
        await call(writer, "create_record", { object: "deals", values: { name: "Agent deal" } }),
      );
    const read = z.object({ activity: z.array(z.object({ actor: z.string() })) }).parse(
      await call(writer, "get_record", {
        include: ["activity"],
        object: "deals",
        recordId: created.created.id,
      }),
    );
    assert.deepEqual(
      read.activity.map((event) => event.actor),
      ["Claude Code (api_key)"],
    );
  });

  test("a key that can write but not read gets back only the ids of what it writes", async () => {
    const writeOnly = createWorkspaceContext({
      actor: { id: "key-3", name: "Importer", type: "api_key" },
      organizationId: fixture.organizationId,
      scopes: ["records:write"],
    });
    const created = await call(writeOnly, "create_record", {
      object: "deals",
      values: { name: "Imported deal" },
    });
    const { id } = z.object({ created: z.object({ id: z.string() }) }).parse(created).created;
    assert.deepEqual(created, { created: { id }, object: "deals" });
    assert.deepEqual(
      await call(writeOnly, "update_record", { object: "deals", recordId: id, values: {} }),
      { object: "deals", updated: { id } },
    );
    await assert.rejects(
      call(writeOnly, "get_record", { object: "deals", recordId: id }),
      hasCode("FORBIDDEN"),
    );
  });

  test("a write whose recording is delayed says so, and not to redo it", async () => {
    for (const name of ["create_record", "update_record", "delete_records"]) {
      const description = findAgentTool(name)?.description ?? "";
      assert.match(description, /RECORDING_DELAYED/u, name);
      assert.match(description, /don't (?:redo|retry|create)/u, name);
      assert.match(description, /OUTCOME_UNKNOWN error .* get_record the ids it names/u, name);
    }
    const warningSchema = z.object({
      attributeIds: z.array(z.string()),
      code: z.literal("RECORDING_DELAYED"),
      message: z.string(),
    });
    try {
      // Our database refuses the workspace's events: each write is saved to its table, and its
      // activity is left to the recovery sweep.
      const outcomes = await withAppTrigger(
        "record_event",
        fixture.organizationId,
        REFUSE_FOR_GOOD,
        async () => {
          const created = await call(copilot, "create_record", {
            object: "deals",
            values: { name: "Delayed" },
          });
          const { id } = z.object({ created: z.object({ id: z.string() }) }).parse(created).created;
          const updated = await call(copilot, "update_record", {
            object: "deals",
            recordId: id,
            values: { name: "Still delayed" },
          });
          const deleted = await call(copilot, "delete_records", {
            object: "deals",
            recordIds: [id],
          });
          return [created, updated, deleted];
        },
      );
      const [created, updated, deleted] = outcomes.map((outcome) =>
        warningSchema.parse(outcome.warning),
      );
      assert.equal(
        created?.message,
        "Saved to Workspace database. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest.",
      );
      assert.deepEqual(created?.attributeIds, []);
      assert.match(updated?.message ?? "", /^Saved to Workspace database\./u);
      assert.equal(
        deleted?.message,
        "Deleted from Workspace database. The deletion appears in its activity once this workspace is next used, a minute from now at the earliest.",
      );
      assert.equal(outcomes[2]?.deleted, 1);
    } finally {
      await db
        .delete(recordWriteIntent)
        .where(eq(recordWriteIntent.organizationId, fixture.organizationId));
    }
  });

  test("a warning reaches the model with its code, message and fields", () => {
    for (const code of ["RECORDING_DELAYED", "VALUES_NOT_KEPT"] as const) {
      assert.deepEqual(
        compactWarning({ attributeIds: ["a1"], code, message: "Saved.", recordIds: ["r1"] }),
        { warning: { attributeIds: ["a1"], code, message: "Saved." } },
      );
    }
  });

  test("a write whose outcome is unknown is a tool error naming the records to check", () => {
    const message =
      "Couldn't confirm the change reached Acme: the connection broke while it was saving.";
    assert.equal(
      agentToolErrorMessage(
        "update_record",
        new ORPCError("OUTCOME_UNKNOWN", { data: { recordIds: ["7", "8"] }, message }),
      ),
      `${message} (OUTCOME_UNKNOWN; recordIds: ["7","8"])`,
    );
    assert.equal(
      agentToolErrorMessage("update_record", new ORPCError("NOT_FOUND", { message: "Gone." })),
      "Gone.",
    );
  });

  test("a write saved but not read back is an id with a note, never an empty record", async () => {
    const index = await openObjectIndex(copilot, "deals");
    const notReadBack = { cells: {}, id: "deal-1", values: {} };
    assert.deepEqual(compactWritten(index, notReadBack, { canRead: true }), {
      id: "deal-1",
      note: NOT_READ_BACK_NOTE,
      path: "/objects/deals/deal-1",
    });
    assert.deepEqual(compactWritten(index, notReadBack, { canRead: false }), { id: "deal-1" });
    const name = index.attributes.find((attribute) => attribute.slug === "name");
    assert.ok(name);
    const readBack = { cells: {}, id: "deal-1", values: { [name.id]: "Big" } };
    assert.deepEqual(
      compactRecordSchema.parse(compactWritten(index, readBack, { canRead: true })),
      {
        id: "deal-1",
        label: "Big",
        path: "/objects/deals/deal-1",
        values: { name: "Big" },
      },
    );
    for (const tool of ["create_record", "update_record"]) {
      assert.match(findAgentTool(tool)?.description ?? "", /only an id and a note/u, tool);
    }
  });

  test("the copilot acts with the person's rights only for a verified copilot caller", () => {
    assert.deepEqual(copilot.actor, { id: fixture.userId, name: "Copilot", type: "agent" });
    assert.equal(copilot.scopes, "all");
    assert.equal(copilot.userId, fixture.userId);
    assert.throws(() => copilotWorkspace(null));
    assert.throws(() =>
      copilotWorkspace({
        attributes: { organizationId: fixture.organizationId, threadId: "not-a-uuid" },
        authenticator: COPILOT_AUTHENTICATOR,
        principalId: fixture.userId,
        principalType: "user",
      }),
    );
    assert.throws(() =>
      copilotWorkspace({
        attributes: {
          organizationId: fixture.organizationId,
          threadId: "6f1c1a6e-7f0e-4c1e-9a43-1b2f0d6c9e11",
        },
        authenticator: "local-dev",
        principalId: fixture.userId,
        principalType: "user",
      }),
    );
  });
});
