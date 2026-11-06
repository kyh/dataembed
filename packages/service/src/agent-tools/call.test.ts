import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { SelectOption } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute as attributeTable, recordWriteIntent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { createAttribute, deleteAttribute } from "../crm/attributes";
import { runBookkeeping } from "../crm/bookkeeping";
import { updatedPlan } from "../crm/bookkeeping-plan";
import { createObject } from "../crm/objects";
import { setRecordCells } from "../crm/records";
import { createConnectedFixture } from "../testing/connected-source";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import type { AgentPrincipal } from "./call";
import { callAgentTool } from "./call";
import { compactWritten, MAX_READ_RESULT_CHARS, NOT_READ_BACK_NOTE } from "./compact";
import { openObjectIndex } from "./object-index";
import { findAgentTool } from "./registry";
import { agentToolErrorMessage } from "./tool-errors";

/**
 * Agent tool calls end to end on a fresh workspace (managed People, Companies and Deals with
 * sample rows), the way MCP and the copilot make them: through the app router as the caller,
 * then presented for a model — slugs in, compact JSON with absolute links out, refusals as tool
 * errors with the router's own messages. The test environment has no AI or search keys, so
 * plugin actions report what they need.
 */
const ORIGIN = "https://crm.example.com";

const recordSchema = z.object({
  cells: z.record(z.string(), z.string()).optional(),
  id: z.string(),
  label: z.string().nullable(),
  provenance: z.record(z.string(), z.json()).optional(),
  truncated: z.record(z.string(), z.number()).optional(),
  url: z.string().nullable(),
  values: z.record(z.string(), z.json()),
});
const pageSchema = z.object({
  nextCursor: z.string().nullable(),
  object: z.string(),
  records: z.array(recordSchema),
  /** Null on the pages a cursor continues: the first page's total stands. */
  total: z.object({ count: z.number(), exact: z.boolean() }).nullable(),
});
const labels = (page: z.infer<typeof pageSchema>) => page.records.map((record) => record.label);

/** Whether a described object flags its `domain` attribute as missing. */
const domainMissing = (described: JsonValue) =>
  z
    .object({
      attributes: z.array(z.object({ missing: z.literal(true).optional(), slug: z.string() })),
    })
    .parse(described)
    .attributes.find((one) => one.slug === "domain")?.missing;

const outcomeOf = (principal: AgentPrincipal, name: string, args: JsonObject) => {
  const tool = findAgentTool(name);
  assert.ok(tool, `tool ${name}`);
  return callAgentTool(principal, tool, args, ORIGIN);
};

/** A call that succeeds, as JSON. */
const ok = async (principal: AgentPrincipal, name: string, args: JsonObject = {}) => {
  const outcome = await outcomeOf(principal, name, args);
  assert.ok(outcome.ok, outcome.ok ? "" : `${name}: ${outcome.message}`);
  return outcome.value;
};

/** A call that fails, as its message. */
const refused = async (principal: AgentPrincipal, name: string, args: JsonObject = {}) => {
  const outcome = await outcomeOf(principal, name, args);
  assert.equal(outcome.ok, false, `${name} should fail`);
  return outcome.ok ? "" : outcome.message;
};

describe("agent tool calls", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let copilot: AgentPrincipal;

  /** An API key of the fixture's owner holding `scopes`. */
  const keyWith = (name: string, scopes: readonly Scope[]): AgentPrincipal => ({
    key: {
      creatorId: fixture.userId,
      creatorRole: "owner",
      expiresAt: null,
      id: randomUUID(),
      name,
      organizationId: fixture.organizationId,
      scopes: [...scopes],
    },
    kind: "api_key",
  });

  /** The id of the record of `object` named `name`, as the copilot finds it. */
  const idOf = async (object: string, name: string) => {
    const page = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "name", operator: "eq", value: name }] },
        object,
      }),
    );
    const id = page.records[0]?.id;
    assert.ok(id, `${object}: ${name}`);
    return id;
  };

  before(async () => {
    for (const key of ["EXA_API_KEY", "PARALLEL_API_KEY", "FIRECRAWL_API_KEY"]) {
      process.env[key] = "";
    }
    fixture = await createTestWorkspace("Dana");
    await bootstrapTestWorkspace(fixture.organizationId);
    copilot = { kind: "copilot", organizationId: fixture.organizationId, userId: fixture.userId };
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the records a call read come back presented, labelled and with values by slug", async () => {
    const page = pageSchema.parse(await ok(copilot, "records_list", { object: "people" }));
    assert.equal(page.object, "people");
    assert.ok(labels(page).includes("Maya Rossi"), labels(page).join(","));
    assert.ok(page.records.every((record) => "email" in record.values));
  });

  test("workspace_describe names objects, attributes, options, references and data sources by slug", async () => {
    const described = z
      .object({
        actions: z.array(z.object({ actionId: z.string(), pluginId: z.string() })).optional(),
        dataSources: z.array(
          z.object({ kind: z.string(), name: z.string(), objects: z.array(z.string()) }),
        ),
        dateFilters: z.string(),
        filterOperators: z.record(z.string(), z.array(z.string())),
        objects: z.array(
          z.object({
            attributes: z.array(
              z.object({
                filter: z.string(),
                hidden: z.literal(true).optional(),
                options: z.array(z.string()).optional(),
                references: z.string().optional(),
                slug: z.string(),
              }),
            ),
            dataSource: z.string(),
            labelAttribute: z.string().nullable(),
            slug: z.string(),
            views: z.array(z.object({ id: z.string(), name: z.string() })),
          }),
        ),
      })
      .parse(await ok(copilot, "workspace_describe"));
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
    // A reference filters by the ids of the records it points at.
    assert.equal(company?.filter, "reference");
    assert.deepEqual(described.filterOperators.reference, [
      "eq",
      "ne",
      "inArray",
      "notInArray",
      "isEmpty",
      "isNotEmpty",
    ]);
    assert.ok(people?.views.length);
    const [source] = described.dataSources;
    assert.equal(source?.kind, "managed");
    assert.equal(people?.dataSource, source?.name);
    assert.deepEqual(source?.objects, ["companies", "people", "deals"]);
    assert.deepEqual(described.filterOperators.boolean, ["eq", "ne"]);
    assert.match(described.dateFilters, /use isBetween with explicit dates/u);
    // Neither AI nor a search provider is configured: no plugin action is ready yet.
    assert.deepEqual(described.actions, []);
    // A key that doesn't run plugins isn't told about actions at all.
    const schemaReader = z
      .object({ actions: z.unknown().optional() })
      .parse(await ok(keyWith("Reader", ["schema:read"]), "workspace_describe"));
    assert.equal(schemaReader.actions, undefined);
  });

  test("workspace_describe of one object, by any spelling, flags hidden attributes", async () => {
    await ok(copilot, "attributes_update", {
      attribute: "job_title",
      isHidden: true,
      object: "people",
    });
    try {
      const described = z
        .object({
          objects: z.array(
            z.object({
              attributes: z.array(
                z.object({ hidden: z.literal(true).optional(), slug: z.string() }),
              ),
              slug: z.string(),
            }),
          ),
        })
        .parse(await ok(copilot, "workspace_describe", { object: "People" }));
      assert.deepEqual(
        described.objects.map((object) => object.slug),
        ["people"],
      );
      const jobTitle = described.objects[0]?.attributes.find((one) => one.slug === "job_title");
      assert.equal(jobTitle?.hidden, true);
    } finally {
      await ok(copilot, "attributes_update", {
        attribute: "job_title",
        isHidden: false,
        object: "people",
      });
    }
  });

  test("records_list filters, sorts and pages by slug, with labels and absolute links", async () => {
    const software = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: {
          conditions: [{ attributeId: "industry", operator: "inArray", value: ["software"] }],
        },
        object: "companies",
      }),
    );
    assert.deepEqual(labels(software), ["Acme Corp"]);
    const [acme] = software.records;
    assert.equal(acme?.values.domain, "acme.example");
    assert.equal(
      acme?.url,
      `${ORIGIN}/${fixture.slug}/objects/companies/${encodeURIComponent(acme?.id ?? "")}`,
    );

    const big = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "Employees", operator: "gt", value: 100 }] },
        object: "companies",
        sorts: [{ attributeId: "employees", direction: "desc" }],
      }),
    );
    assert.deepEqual(labels(big), ["Globex", "Acme Corp"]);

    const first = pageSchema.parse(
      await ok(copilot, "records_list", {
        attributeIds: ["email"],
        limit: 2,
        object: "people",
        sorts: [{ attributeId: "name", direction: "asc" }],
      }),
    );
    // The label comes back too, beside the attributes asked for.
    assert.deepEqual(labels(first), ["Ava Patel", "Leo Okafor"]);
    assert.deepEqual(Object.keys(first.records[0]?.values ?? {}), ["email"]);
    assert.ok(first.nextCursor);
    const second = pageSchema.parse(
      await ok(copilot, "records_list", {
        cursor: first.nextCursor,
        limit: 2,
        object: "people",
        sorts: [{ attributeId: "name", direction: "asc" }],
      }),
    );
    assert.deepEqual(labels(second), ["Maya Rossi", "Noah Kim"]);
    assert.ok(first.total);
    assert.equal(second.total, null);

    const searched = pageSchema.parse(
      await ok(copilot, "records_list", { object: "people", search: "rossi" }),
    );
    assert.deepEqual(labels(searched), ["Maya Rossi"]);
    // A reference comes with the target's label.
    const reference = z
      .object({ id: z.string(), label: z.string() })
      .parse(searched.records[0]?.values.company);
    assert.equal(reference.label, "Globex");

    // An agent page is at most 50 records, 20 unless it asks.
    const page = pageSchema.parse(await ok(copilot, "records_list", { object: "people" }));
    assert.ok(page.records.length <= 20);
    assert.match(
      await refused(copilot, "records_list", { limit: 51, object: "people" }),
      /^Invalid input for records_list: limit: /u,
    );
  });

  test("refusals and invalid values come back as tool errors saying what to fix", async () => {
    assert.match(
      await refused(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "revenue", operator: "gt", value: "1" }] },
        object: "companies",
      }),
      /^Companies has no attribute "revenue"\. Its attributes: name,/u,
    );
    assert.match(
      await refused(copilot, "records_list", {
        filter: {
          conditions: [{ attributeId: "industry", operator: "inArray", value: "software" }],
        },
        object: "companies",
      }),
      /filter\.conditions\.0\.value: inArray takes a non-empty list/u,
    );
    assert.equal(
      await refused(copilot, "records_list", { object: "planets" }),
      `No object "planets" in this workspace. Its objects' slugs: companies, deals, people.`,
    );
    assert.equal(
      await refused(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "name", operator: "inArray", value: ["Acme"] }] },
        object: "companies",
      }),
      'Name can\'t be filtered with "inArray". It takes: iLike, notILike, startsWith, endsWith, eq, ne, isEmpty, isNotEmpty.',
    );
    // A name where a reference's record id belongs: how to find the id.
    const ava = await idOf("people", "Ava Patel");
    assert.match(
      await refused(copilot, "records_update", {
        object: "people",
        recordId: ava,
        values: { company: "Acme Corp" },
      }),
      /^Company: .* Company takes the id of a record of companies: records_search with object "companies" finds it by name\.$/u,
    );
    const timeZone = z
      .object({ properties: z.object({ timeZone: z.object({ description: z.string() }) }) })
      .parse(findAgentTool("records_list")?.inputJsonSchema);
    assert.match(timeZone.properties.timeZone.description, /default UTC/u);
    const deal = await refused(copilot, "records_create", {
      object: "deals",
      records: [{ values: { name: "Big", stage: "Won" } }],
    });
    assert.match(deal, /Pick one of: lead \(Lead\), qualified \(Qualified\)/u);
    assert.match(
      await refused(copilot, "records_create", {
        object: "people",
        records: [{ values: { nickname: "Sam" } }],
      }),
      /no attribute "nickname"/u,
    );
    assert.match(
      await refused(keyWith("Reader", ["records:read"]), "records_create", {
        object: "deals",
        records: [{ values: { name: "Nope" } }],
      }),
      /^This key doesn't have Change records \(records:write\)\./u,
    );
    // Customizing a page, even only for oneself, changes the schema.
    assert.match(
      await refused(keyWith("Reader", ["records:read"]), "layouts_update", {
        audience: "me",
        ops: [{ op: "reset" }],
        revision: 0,
        surface: "shell",
      }),
      /^This key doesn't have .* \(schema:write\)\./u,
    );
  });

  test("records are created, read, related, changed and deleted by slug, as the caller", async () => {
    const initech = await idOf("companies", "Initech");
    const created = z.object({ object: z.literal("people"), record: recordSchema }).parse(
      await ok(copilot, "records_create", {
        object: "people",
        records: [
          {
            values: {
              "Job title": "CFO",
              company: initech,
              email: "sam@initech.example",
              name: "Sam Lee",
            },
          },
        ],
      }),
    );
    assert.equal(created.record.label, "Sam Lee");
    assert.equal(created.record.values.job_title, "CFO");
    const samId = created.record.id;

    const updated = z.object({ record: recordSchema }).parse(
      await ok(copilot, "records_update", {
        object: "people",
        recordId: samId,
        values: { job_title: "CEO" },
      }),
    );
    assert.equal(updated.record.values.job_title, "CEO");

    const read = z
      .object({ record: recordSchema })
      .parse(await ok(copilot, "records_get", { object: "people", recordId: samId }));
    assert.deepEqual(read.record.values.company, { id: initech, label: "Initech" });
    assert.equal(
      read.record.url,
      `${ORIGIN}/${fixture.slug}/objects/people/${encodeURIComponent(samId)}`,
    );

    const events = z
      .object({
        events: z.array(
          z.object({
            actor: z.string(),
            changes: z
              .record(z.string(), z.object({ after: z.json(), before: z.json().optional() }))
              .optional(),
            kind: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "records_events", { object: "people", recordId: samId }));
    assert.deepEqual(
      events.events.map((event) => [event.kind, event.actor]),
      [
        ["updated", "Copilot (agent)"],
        ["created", "Copilot (agent)"],
      ],
    );
    assert.deepEqual(events.events[0]?.changes?.job_title, { after: "CEO", before: "CFO" });

    const related = z
      .object({
        related: z.array(
          z.object({
            object: z.string(),
            records: z.array(
              z.object({ label: z.string().nullable(), url: z.string().nullable() }),
            ),
            total: z.number(),
            via: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "records_related", { object: "companies", recordId: initech }));
    const people = related.related.find((group) => group.object === "people");
    assert.equal(people?.via, "company");
    assert.deepEqual(people?.records.map((record) => record.label).toSorted(), [
      "Leo Okafor",
      "Sam Lee",
    ]);

    const batch = z
      .object({
        count: z.number(),
        object: z.string(),
        records: z.array(z.object({ id: z.string(), label: z.string(), url: z.string() })),
      })
      .parse(
        await ok(keyWith("Importer", ["records:read", "records:write"]), "records_create", {
          object: "deals",
          records: [{ values: { name: "One" } }, { values: { name: "Two" } }],
        }),
      );
    assert.deepEqual(
      batch.records.map((record) => record.label),
      ["One", "Two"],
    );
    assert.equal(batch.count, 2);
    const keyEvents = z.object({ events: z.array(z.object({ actor: z.string() })) }).parse(
      await ok(copilot, "records_events", {
        object: "deals",
        recordId: batch.records[0]?.id ?? "",
      }),
    );
    assert.deepEqual(
      keyEvents.events.map((event) => event.actor),
      ["Importer (api_key)"],
    );

    const deleted = await ok(copilot, "records_delete", {
      object: "people",
      recordIds: [samId],
    });
    assert.deepEqual(deleted, { deleted: 1 });
    assert.match(
      await refused(copilot, "records_get", { object: "people", recordId: samId }),
      /^No person with id /u,
    );
  });

  test("a key that writes but can't read gets back only ids", async () => {
    const writer = keyWith("Importer", ["records:write"]);
    const created = await ok(writer, "records_create", {
      object: "deals",
      records: [{ values: { name: "Imported deal" } }],
    });
    const { id } = z.object({ record: z.object({ id: z.string() }) }).parse(created).record;
    assert.deepEqual(created, { object: "deals", record: { id } });
    assert.deepEqual(
      await ok(writer, "records_update", { object: "deals", recordId: id, values: {} }),
      { object: "deals", record: { id } },
    );
  });

  test("a write whose recording is delayed is saved, with its warning by slug", async () => {
    try {
      const created = await withAppTrigger(
        "record_event",
        fixture.organizationId,
        REFUSE_FOR_GOOD,
        () =>
          ok(copilot, "records_create", {
            object: "deals",
            records: [{ values: { name: "Delayed" } }],
          }),
      );
      const { warning } = z
        .object({
          warning: z.object({
            attributes: z.array(z.string()),
            code: z.literal("RECORDING_DELAYED"),
            message: z.string(),
          }),
        })
        .parse(created);
      assert.equal(
        warning.message,
        "Saved to Workspace database. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest.",
      );
    } finally {
      await db
        .delete(recordWriteIntent)
        .where(eq(recordWriteIntent.organizationId, fixture.organizationId));
    }
    for (const name of ["records_create", "records_update", "records_update_many"]) {
      const description = findAgentTool(name)?.description ?? "";
      assert.match(description, /RECORDING_DELAYED|records_create/u, name);
      assert.match(description, /OUTCOME_UNKNOWN/u, name);
    }
  });

  test("a write saved but not read back is an id with a note, never an empty record", async () => {
    const index = await openObjectIndex(fixture.organizationId, "deals");
    const notReadBack = { id: "deal-1", readBack: false } as const;
    const links = { origin: ORIGIN, workspace: fixture.slug };
    assert.deepEqual(compactWritten(index, notReadBack, { canRead: true, links }), {
      id: "deal-1",
      note: NOT_READ_BACK_NOTE,
      url: `${ORIGIN}/${fixture.slug}/objects/deals/deal-1`,
    });
    assert.deepEqual(compactWritten(index, notReadBack, { canRead: false, links }), {
      id: "deal-1",
    });
  });

  test("a write whose outcome is unknown is a tool error naming the records to check", () => {
    const message =
      "Couldn't confirm the change reached Acme: the connection broke while it was saving.";
    assert.equal(
      agentToolErrorMessage(
        "records_update",
        new ORPCError("OUTCOME_UNKNOWN", { data: { recordIds: ["7", "8"] }, message }),
      ),
      `${message} (OUTCOME_UNKNOWN; recordIds: ["7","8"])`,
    );
    assert.equal(
      agentToolErrorMessage("records_update", new ORPCError("NOT_FOUND", { message: "Gone." })),
      "Gone.",
    );
  });

  test("a write that fails on our side is a tool error naming the write the server log names", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    // Text our database refuses to compare (a NUL): a failure no code maps.
    const message = await refused(copilot, "records_create", {
      object: "people\u0000",
      records: [{ values: { name: "Nul" } }],
    });
    const [line] = logged.mock.calls;
    const { writeId } = z.object({ writeId: z.uuid() }).parse(line?.arguments[1]);
    assert.equal(
      message,
      `The write failed unexpectedly. Try again; if it keeps failing, report write ${writeId} (the server log has its details).`,
    );
    assert.equal(logged.mock.callCount(), 1, "logged once, by the write");
  });

  test("multi-record writes list at most 100 records, with the rest counted", async () => {
    const createBatch = async (from: number, count: number) =>
      z.object({ count: z.number(), records: z.array(z.object({ id: z.string() })) }).parse(
        await ok(copilot, "records_create", {
          object: "deals",
          records: Array.from({ length: count }, (_, index) => ({
            values: { name: `Bulk ${from + index}` },
          })),
        }),
      );
    const first = await createBatch(0, 100);
    assert.equal(first.records.length, 100);
    assert.equal(first.count, 100);
    const second = await createBatch(100, 30);
    const ids = [...first.records, ...second.records].map((record) => record.id);
    const updated = z
      .object({ count: z.number(), more: z.string(), records: z.array(z.json()) })
      .parse(
        await ok(copilot, "records_update_many", {
          object: "deals",
          updates: ids.map((recordId, index) => ({ recordId, values: { name: `Bulk ${index}!` } })),
        }),
      );
    assert.equal(updated.count, 130);
    assert.equal(updated.records.length, 100);
    assert.equal(updated.more, "30 more records were saved too.");
    assert.ok(JSON.stringify(updated).length < MAX_READ_RESULT_CHARS);
    await ok(copilot, "records_delete", { object: "deals", recordIds: ids });
  });

  test("a read too large to return is a tool error asking for less, never cut JSON", async () => {
    const wide = await createObject(fixture.workspace, {
      icon: "box",
      labelPlural: "Essays",
      labelSingular: "Essay",
    });
    const slugs: string[] = [];
    for (let index = 0; index < 35; index += 1) {
      const { attribute } = await createAttribute(fixture.workspace, {
        config: {},
        label: `Part ${index}`,
        object: wide.object.slug,
        type: "long_text",
      });
      slugs.push(attribute.slug);
    }
    const essay = Object.fromEntries(slugs.map((slug) => [slug, "x".repeat(2500)]));
    const created = z.object({ record: z.object({ id: z.string() }) }).parse(
      await ok(copilot, "records_create", {
        object: wide.object.slug,
        records: [{ values: { ...essay, name: "Long" } }],
      }),
    );
    const message = await refused(copilot, "records_get", {
      object: wide.object.slug,
      recordId: created.record.id,
    });
    // The refusal names this tool's own ways to ask for less.
    assert.match(
      message,
      /^The result of records_get is too large to return \(\d[\d,]+ characters\)\. Ask for less: fewer attributes \(attributeIds\)\. Nothing was cut or skipped\.$/u,
    );
    // Narrowed, it fits, whole.
    const narrowed = z.object({ record: recordSchema }).parse(
      await ok(copilot, "records_get", {
        attributeIds: slugs.slice(0, 5),
        object: wide.object.slug,
        recordId: created.record.id,
      }),
    );
    // Only those values (the label comes back as the record's label).
    assert.deepEqual(Object.keys(narrowed.record.values).toSorted(), slugs.slice(0, 5));
    assert.equal(narrowed.record.label, "Long");
    assert.equal(narrowed.record.values[slugs[0] ?? ""], "x".repeat(2500));
    // A list cuts text shorter, and says so.
    const page = pageSchema.parse(
      await ok(copilot, "records_list", {
        attributeIds: slugs.slice(0, 5),
        object: wide.object.slug,
      }),
    );
    assert.equal(page.records.length, 1);
    assert.equal(page.records[0]?.truncated?.[slugs[0] ?? ""], 2500);
  });

  test("results never echo a secret the call was given", async () => {
    const secret = `sk-test-${randomUUID()}`;
    const result = await ok(copilot, "plugins_set_secrets", {
      pluginId: "web-search",
      secrets: { exaApiKey: secret },
    });
    assert.doesNotMatch(JSON.stringify(result), new RegExp(secret, "u"));
    await ok(copilot, "plugins_set_secrets", {
      pluginId: "web-search",
      secrets: { exaApiKey: null },
    });

    const password = `pw-${randomUUID()}`;
    const tested = await outcomeOf(copilot, "data_sources_test_connection", {
      connection: {
        database: "nowhere",
        host: "127.0.0.1",
        kind: "postgres",
        password,
        port: 1,
        sslMode: "disable",
        username: "nobody",
      },
    });
    const text = tested.ok ? JSON.stringify(tested.value) : tested.message;
    assert.doesNotMatch(text, new RegExp(password, "u"));
  });

  test("plugin actions and runs say what they need", async () => {
    assert.deepEqual(await ok(copilot, "plugins_list_actions", { object: "companies" }), {
      actions: [],
    });
    assert.match(
      await refused(copilot, "plugins_run_action", {
        actionId: "web-search",
        input: { query: "dataembed" },
        pluginId: "web-search",
      }),
      /^Add an Exa/u,
    );
    assert.match(
      await refused(copilot, "plugins_run_action", {
        actionId: "nope",
        pluginId: "no-such-plugin",
      }),
      /No plugin "no-such-plugin"/u,
    );
    assert.match(
      await refused(copilot, "runs_get", { runId: "00000000-0000-4000-8000-000000000000" }),
      /^No such run in this workspace\.$/u,
    );
  });

  test("invitations come with their links, and a new key's token with a warning to store it", async () => {
    const email = `${randomUUID()}@example.com`;
    const invited = z
      .object({ invitation: z.object({ email: z.string(), id: z.string(), url: z.string() }) })
      .parse(await ok(copilot, "workspace_invite", { email, role: "member" }));
    assert.equal(invited.invitation.url, `${ORIGIN}/invite/${invited.invitation.id}`);
    const listed = z
      .object({ invitations: z.array(z.object({ email: z.string(), url: z.string() })) })
      .parse(await ok(copilot, "workspace_invitations"));
    assert.ok(listed.invitations.some((invitation) => invitation.email === email));
    await ok(copilot, "workspace_revoke_invitation", { email });

    const minted = z
      .object({
        apiKey: z.object({ id: z.string(), scopes: z.array(z.string()) }),
        note: z.string(),
        token: z.string().startsWith("de_"),
      })
      .parse(
        await ok(copilot, "api_keys_create", { name: "Agent's key", scopes: ["records:read"] }),
      );
    assert.match(minted.note, /shown once/u);
    await ok(copilot, "api_keys_revoke", { key: "Agent's key" });
  });

  test("objects_get names attributes like workspace_describe and view configs by slug", async () => {
    const view = z.object({ view: z.object({ id: z.string() }) }).parse(
      await ok(copilot, "views_create", {
        config: {
          columns: [{ attributeId: "email" }],
          filter: { conditions: [{ attributeId: "name", operator: "iLike", value: "a" }] },
        },
        name: "Agent view",
        object: "people",
      }),
    );
    const object = z
      .object({
        attributes: z.array(z.object({ references: z.string().optional(), slug: z.string() })),
        object: z.object({ labelAttribute: z.string(), slug: z.string() }),
        views: z.array(
          z.object({
            config: z.object({
              columns: z.array(z.object({ attributeId: z.string() })),
              filter: z.object({ conditions: z.array(z.object({ attributeId: z.string() })) }),
            }),
            id: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "objects_get", { object: "people" }));
    assert.equal(object.object.labelAttribute, "name");
    assert.equal(
      object.attributes.find((attribute) => attribute.slug === "company")?.references,
      "companies",
    );
    const saved = object.views.find((candidate) => candidate.id === view.view.id);
    assert.deepEqual(
      saved?.config.columns.map((column) => column.attributeId),
      ["email"],
    );
    assert.deepEqual(
      saved?.config.filter.conditions.map((condition) => condition.attributeId),
      ["name"],
    );
    // A filter patch keeps the columns.
    await ok(copilot, "views_update", {
      config: { filter: { conditions: [] } },
      object: "people",
      view: "Agent view",
    });
    const patched = z
      .object({
        views: z.array(
          z.object({ config: z.object({ columns: z.array(z.json()) }), id: z.string() }),
        ),
      })
      .parse(await ok(copilot, "objects_get", { object: "people" }));
    assert.equal(
      patched.views.find((candidate) => candidate.id === view.view.id)?.config.columns.length,
      1,
    );
    await ok(copilot, "views_delete", { object: "people", view: "Agent view" });
  });

  test("one views_create makes a board of Deals by stage; a table and back keeps its options", async () => {
    const presented = z.object({
      view: z.object({
        id: z.string(),
        options: z.record(z.string(), z.json()),
        type: z.string(),
        url: z.string(),
      }),
    });
    const { view } = presented.parse(
      await ok(copilot, "views_create", {
        name: "Pipeline",
        object: "deals",
        options: { groupBy: "stage" },
        type: "kanban/board",
      }),
    );
    assert.equal(view.type, "kanban/board");
    assert.equal(view.options.groupBy, "stage");
    assert.ok(view.url.startsWith(ORIGIN));
    assert.ok(view.url.endsWith(`/objects/deals?view=${view.id}`));
    const deals = z
      .object({
        views: z.array(
          z.object({
            id: z.string(),
            options: z.record(z.string(), z.json()),
            type: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "objects_get", { object: "deals" }));
    const board = deals.views.find((candidate) => candidate.id === view.id);
    assert.equal(board?.type, "kanban/board");
    assert.equal(board?.options.groupBy, "stage");

    const table = presented.parse(
      await ok(copilot, "views_update", { object: "deals", type: "table", view: "Pipeline" }),
    );
    assert.deepEqual([table.view.type, table.view.options], ["table", {}]);
    const back = presented.parse(
      await ok(copilot, "views_update", {
        object: "deals",
        type: "kanban/board",
        view: "Pipeline",
      }),
    );
    assert.equal(back.view.options.groupBy, "stage");

    const notSelect = await refused(copilot, "views_create", {
      name: "By name",
      object: "deals",
      options: { groupBy: "name" },
      type: "kanban/board",
    });
    assert.match(notSelect, /stage/u);
    await ok(copilot, "views_delete", { object: "deals", view: "Pipeline" });
  });

  test("long text: lists and write results cut it and say so; records_get reads it whole", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: {},
      label: "Notes",
      object: "companies",
      type: "long_text",
    });
    const long = `${"Pricing tiers and renewal terms. ".repeat(145)}Discuss the 12% discount.`;
    try {
      const created = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_create", {
          object: "companies",
          records: [{ values: { name: "Longform", notes: long } }],
        }),
      );
      const { id } = created.record;
      // The write result is cut, and names the cut value with its full length.
      assert.equal(created.record.truncated?.notes, long.length);
      assert.ok(String(created.record.values.notes).length <= 300);
      const listed = pageSchema.parse(
        await ok(copilot, "records_list", {
          filter: { conditions: [{ attributeId: "name", operator: "eq", value: "Longform" }] },
          object: "companies",
        }),
      );
      assert.equal(listed.records[0]?.truncated?.notes, long.length);
      // One record read is whole, and names nothing as cut.
      const read = z
        .object({ record: recordSchema })
        .parse(await ok(copilot, "records_get", { object: "companies", recordId: id }));
      assert.equal(read.record.values.notes, long);
      assert.equal(read.record.truncated, undefined);
      // Only some attributes (and the label).
      const narrow = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_get", {
          attributeIds: ["notes"],
          object: "companies",
          recordId: id,
        }),
      );
      assert.deepEqual(Object.keys(narrow.record.values), ["notes"]);
      assert.equal(narrow.record.label, "Longform");
      // A long change in the activity is cut on each side, and says so.
      await ok(copilot, "records_update", {
        object: "companies",
        recordId: id,
        values: { notes: `${long} Signed.` },
      });
      const events = z
        .object({
          events: z.array(
            z.object({
              changes: z
                .record(
                  z.string(),
                  z.object({ truncated: z.record(z.string(), z.number()).optional() }),
                )
                .optional(),
            }),
          ),
        })
        .parse(await ok(copilot, "records_events", { object: "companies", recordId: id }));
      assert.deepEqual(events.events[0]?.changes?.notes?.truncated, {
        after: long.length + 8,
        before: long.length,
      });
      for (const name of ["records_update", "records_update_many"]) {
        assert.match(findAgentTool(name)?.description ?? "", /[Nn]ever write back/u, name);
      }
      await ok(copilot, "records_delete", { object: "companies", recordIds: [id] });
    } finally {
      await deleteAttribute(fixture.workspace, { attribute: attribute.id, object: "companies" });
    }
  });

  test("objects_list names each object by slug, name and data source", async () => {
    const listed = z
      .object({
        objects: z.array(
          z.strictObject({ dataSource: z.string(), name: z.string(), slug: z.string() }),
        ),
      })
      .parse(await ok(copilot, "objects_list"));
    assert.deepEqual(
      listed.objects.find((object) => object.slug === "people"),
      {
        dataSource: "Workspace database",
        name: "People",
        slug: "people",
      },
    );
  });

  test("records filter by the record a reference points at", async () => {
    const globex = await idOf("companies", "Globex");
    const people = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "company", operator: "eq", value: globex }] },
        object: "people",
      }),
    );
    assert.deepEqual(labels(people), ["Maya Rossi"]);
  });

  test("a select filters by option value: a label is refused with the options, and a saved view drops a removed one", async () => {
    assert.equal(
      await refused(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "industry", operator: "eq", value: "Software" }] },
        object: "companies",
      }),
      'Industry has no option "Software". Filter by option values: software (Software), financial_services (Financial services), manufacturing (Manufacturing), healthcare (Healthcare), retail (Retail).',
    );
    const { view } = z.object({ view: z.object({ id: z.string() }) }).parse(
      await ok(copilot, "views_create", {
        config: {
          filter: {
            conditions: [
              { attributeId: "industry", operator: "inArray", value: ["software", "retail"] },
            ],
          },
        },
        name: "Software and retail",
        object: "companies",
      }),
    );
    const industry = z
      .object({
        attribute: z.object({
          config: z.object({
            options: z.array(z.object({ color: z.string(), label: z.string(), value: z.string() })),
          }),
        }),
      })
      .parse(
        await ok(copilot, "attributes_update", {
          attribute: "industry",
          config: {},
          object: "companies",
        }),
      ).attribute.config.options;
    try {
      await ok(copilot, "attributes_update", {
        attribute: "industry",
        config: { options: industry.filter((option) => option.value !== "retail") },
        object: "companies",
      });
      // The view keeps its other option, and still lists.
      const page = pageSchema.parse(
        await ok(copilot, "records_list", { object: "companies", viewId: view.id }),
      );
      assert.deepEqual(labels(page), ["Acme Corp"]);
      const object = z
        .object({
          views: z.array(
            z.object({
              config: z.object({
                filter: z.object({
                  conditions: z.array(
                    z.object({ attributeId: z.string(), operator: z.string(), value: z.json() }),
                  ),
                }),
              }),
              id: z.string(),
            }),
          ),
        })
        .parse(await ok(copilot, "objects_get", { object: "companies" }));
      assert.deepEqual(
        object.views.find((candidate) => candidate.id === view.id)?.config.filter.conditions,
        [{ attributeId: "industry", operator: "inArray", value: ["software"] }],
      );
    } finally {
      await ok(copilot, "attributes_update", {
        attribute: "industry",
        config: { options: industry },
        object: "companies",
      });
      await ok(copilot, "views_delete", { object: "companies", view: "Software and retail" });
    }
  });

  test("the overview shortens a long option list and says so; the object's own description tells all", async () => {
    const options: SelectOption[] = Array.from({ length: 40 }, (_, index) => ({
      color: "blue",
      label: `Stage ${index + 1}`,
      value: `stage_${index + 1}`,
    }));
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { options },
      label: "Pipeline step",
      object: "deals",
      type: "select",
    });
    const attributeSchema = z.object({
      options: z.array(z.string()),
      slug: z.string(),
      truncated: z.array(z.string()).optional(),
    });
    const stepOf = (described: JsonValue) =>
      z
        .object({ objects: z.array(z.object({ attributes: z.array(z.json()), slug: z.string() })) })
        .parse(described)
        .objects.find((object) => object.slug === "deals")
        ?.attributes.map((one) => attributeSchema.safeParse(one).data)
        .find((one) => one?.slug === "pipeline_step");
    try {
      const overview = stepOf(await ok(copilot, "workspace_describe"));
      assert.equal(overview?.options.length, 30);
      assert.deepEqual(overview?.truncated, ["options"]);
      const one = stepOf(await ok(copilot, "workspace_describe", { object: "deals" }));
      assert.equal(one?.options.length, 40);
      assert.equal(one?.options.at(-1), "stage_40 (Stage 40)");
      assert.equal(one?.truncated, undefined);
      const fromGet = z
        .object({ attributes: z.array(z.json()) })
        .parse(await ok(copilot, "objects_get", { object: "deals" }))
        .attributes.map((entry) => attributeSchema.safeParse(entry).data)
        .find((entry) => entry?.slug === "pipeline_step");
      assert.equal(fromGet?.options.length, 40);
    } finally {
      await deleteAttribute(fixture.workspace, { attribute: attribute.id, object: "deals" });
    }
  });

  test("an attribute whose column went missing is flagged", async () => {
    const attributes = await db.query.attribute.findMany({
      where: { organizationId: fixture.organizationId },
    });
    const domain = attributes.find((row) => row.slug === "domain");
    assert.ok(domain);
    await db
      .update(attributeTable)
      .set({ drift: "missing" })
      .where(eq(attributeTable.id, domain.id));
    try {
      const described = z
        .object({ objects: z.array(z.json()) })
        .parse(await ok(copilot, "workspace_describe", { object: "companies" }));
      assert.equal(domainMissing(described.objects[0] ?? null), true);
      assert.equal(domainMissing(await ok(copilot, "objects_get", { object: "companies" })), true);
    } finally {
      await db.update(attributeTable).set({ drift: "ok" }).where(eq(attributeTable.id, domain.id));
    }
  });

  test("records_get tells what an AI value is based on: model, sources, evidence and reasoning, for the fields it shows", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "Which segment?" } },
      label: "Segment",
      object: "companies",
      type: "ai-enrich/ai",
    });
    try {
      const acme = await idOf("companies", "Acme Corp");
      await setRecordCells(fixture.workspace, {
        cells: [
          {
            attributeId: attribute.id,
            provenance: {
              evidence: "Acme sells developer tools to engineering teams.",
              model: "claude-review",
              reasoning: "The description says developer tools.",
              sources: [{ title: "Acme", url: "https://acme.example" }],
            },
            recordId: acme,
            status: "done",
            value: "Developer tools",
          },
        ],
        object: "companies",
      });
      const read = z
        .object({ record: recordSchema })
        .parse(await ok(copilot, "records_get", { object: "companies", recordId: acme }));
      const told = {
        by: "Dana (user)",
        evidence: "Acme sells developer tools to engineering teams.",
        model: "claude-review",
        reasoning: "The description says developer tools.",
        sources: [{ title: "Acme", url: "https://acme.example" }],
      };
      assert.deepEqual(read.record.provenance?.segment, told);
      // A hidden field is left out, its provenance with it, unless it is asked for.
      await ok(copilot, "attributes_update", {
        attribute: attribute.id,
        isHidden: true,
        object: "companies",
      });
      const hidden = z
        .object({ record: recordSchema })
        .parse(await ok(copilot, "records_get", { object: "companies", recordId: acme }));
      assert.equal(hidden.record.values.segment, undefined);
      assert.equal(hidden.record.provenance, undefined);
      const asked = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_get", {
          attributeIds: ["segment"],
          object: "companies",
          recordId: acme,
        }),
      );
      assert.equal(asked.record.values.segment, "Developer tools");
      assert.deepEqual(asked.record.provenance?.segment, told);
    } finally {
      await deleteAttribute(fixture.workspace, { attribute: attribute.id, object: "companies" });
    }
  });

  test("records_events tells a value a later edit superseded and a value set again apart from a change, and a record's first values from both", async () => {
    const { attribute: summary } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "Sum up" } },
      label: "Summary",
      object: "people",
      type: "ai-enrich/ai",
    });
    try {
      const people = await openObjectIndex(fixture.organizationId, "people");
      const created = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_create", {
          object: "people",
          records: [{ values: { job_title: null, name: "Kim Park" } }],
        }),
      );
      const recordId = created.record.id;
      // A write that proved the record (its seq) before a later edit, and is recorded after it.
      const [taken] = await db.execute(
        sql`SELECT nextval('public.record_write_seq')::int AS seq, now()::text AS at`,
      );
      const seq = z.object({ at: z.string(), seq: z.number() }).parse(taken);
      const later = { object: "people", recordId, values: { summary: "Later" } };
      await ok(copilot, "records_update", later);
      const late = await runBookkeeping(
        {
          ...updatedPlan(
            {
              actor: fixture.workspace.actor,
              key: ["id"],
              objectId: people.object.id,
              organizationId: fixture.organizationId,
              writeId: randomUUID(),
            },
            [
              {
                cells: [
                  {
                    attributeId: summary.id,
                    error: null,
                    provenance: { actor: fixture.workspace.actor },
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
      await ok(copilot, "records_update", later);
      const events = z
        .object({
          events: z.array(
            z.object({
              changes: z.record(z.string(), z.json()).optional(),
              kind: z.string(),
            }),
          ),
        })
        .parse(await ok(copilot, "records_events", { object: "people", recordId }));
      assert.deepEqual(
        events.events.map((event) => [event.kind, event.changes ?? null]),
        [
          ["updated", { summary: { after: "Later", setAgain: true } }],
          ["updated", { summary: { after: "Later", before: null } }],
          ["updated", { summary: { after: "Earlier", superseded: true } }],
          ["created", { job_title: { after: null }, name: { after: "Kim Park" } }],
        ],
      );
    } finally {
      await deleteAttribute(fixture.workspace, { attribute: summary.id, object: "people" });
    }
  });

  test("records_events pages up to 100 events, as the app's timeline shows", async () => {
    const acme = await idOf("companies", "Acme Corp");
    await ok(copilot, "records_events", { limit: 100, object: "companies", recordId: acme });
    assert.match(
      await refused(copilot, "records_events", { limit: 101, object: "companies", recordId: acme }),
      /^Invalid input for records_events: limit: /u,
    );
  });

  test(
    "a source with too many tables to list is listed by name, and each table reads with tables",
    { skip: dbSuiteSkip },
    async () => {
      const tables = Array.from(
        { length: 600 },
        (_, index) => `t_${String(index).padStart(3, "0")}`,
      );
      const connected = await createConnectedFixture(
        (S) => tables.map((table) => `CREATE TABLE ${S}.${table} (id int PRIMARY KEY);`).join("\n"),
        [],
      );
      try {
        const owner: AgentPrincipal = {
          kind: "copilot",
          organizationId: connected.owner.organizationId,
          userId: connected.owner.userId,
        };
        const source = `Fixture ${connected.schema}`;
        const listed = z
          .object({ note: z.string(), tables: z.array(z.string()) })
          .parse(await ok(owner, "data_sources_introspect", { dataSource: source }));
        assert.equal(listed.tables.length, 600);
        assert.equal(listed.tables[0], `${connected.schema}.t_000`);
        assert.match(listed.note, /only their names fit/u);
        const one = z
          .object({ tables: z.array(z.object({ columns: z.array(z.json()), table: z.string() })) })
          .parse(
            await ok(owner, "data_sources_introspect", {
              dataSource: source,
              tables: [{ schema: connected.schema, table: "t_042" }],
            }),
          );
        assert.equal(one.tables[0]?.table, "t_042");
        assert.equal(one.tables[0]?.columns.length, 1);
      } finally {
        await connected.remove();
      }
    },
  );
});
