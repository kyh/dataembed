import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { SelectOption } from "@repo/contract/crm/attribute-schema";
import { selectOptionColorSchema } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity as activityTable, attribute as attributeTable } from "@repo/db/drizzle-schema";
import { invitation as invitationTable } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { APP_URL } from "../auth/app-url";
import { clearOldActivityValues } from "../activity/activity";
import { updateAttribute } from "../object/attributes";
import { recordHealth, startSync } from "../data-source/source-health";
import { agentPrincipal } from "../testing/agent-sessions";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  addSalesColumn,
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  dropSalesColumn,
  testKeyPrincipal,
} from "../testing/workspace.fixture";
import type { CredentialPrincipal } from "../orpc-context";
import { callAgentTool } from "./call";
import { MAX_READ_RESULT_CHARS } from "./compact";
import { findAgentTool } from "./registry";

const ORIGIN = "https://crm.example.com";

const recordSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  truncated: z.record(z.string(), z.number()).optional(),
  url: z.string().nullable(),
  values: z.record(z.string(), z.json()),
});

const pageSchema = z.object({
  nextCursor: z.string().nullable(),
  object: z.string(),
  records: z.array(recordSchema),
  total: z.object({ count: z.number(), kind: z.string() }).nullable(),
});

const labels = (page: z.infer<typeof pageSchema>) => page.records.map((record) => record.label);

const domainMissing = (described: JsonValue) =>
  z
    .object({
      attributes: z.array(z.object({ missing: z.literal(true).optional(), slug: z.string() })),
    })
    .parse(described)
    .attributes.find((one) => one.slug === "domain")?.missing;

const approvalAnswer = z.object({
  approval: z.object({ run: z.object({ result: z.json(), state: z.literal("succeeded") }) }),
});

const outcomeOf = (principal: CredentialPrincipal, name: string, args: JsonObject) => {
  const tool = findAgentTool(name);
  assert.ok(tool, `tool ${name}`);

  return callAgentTool(principal, tool, args, ORIGIN);
};

const ok = async (principal: CredentialPrincipal, name: string, args: JsonObject = {}) => {
  const outcome = await outcomeOf(principal, name, args);

  return outcome.kind === "ran"
    ? JSON.parse(outcome.text)
    : assert.fail(`${name}: ${outcome.text}`);
};

const refused = async (principal: CredentialPrincipal, name: string, args: JsonObject = {}) => {
  const outcome = await outcomeOf(principal, name, args);
  assert.equal(outcome.kind, "failed", `${name} should fail: ${outcome.text}`);

  return outcome.text;
};

const held = async (principal: CredentialPrincipal, name: string, args: JsonObject) => {
  const outcome = await outcomeOf(principal, name, args);

  if (outcome.kind !== "held") {
    return assert.fail(`${name} should wait for approval: ${outcome.text}`);
  }

  assert.ok(outcome.text.includes(`approval ${outcome.approval.id}: `), outcome.text);

  return outcome.approval.id;
};

describe("agent tool calls", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let copilot: CredentialPrincipal;

  const approvedAnswer = async (principal: CredentialPrincipal, name: string, args: JsonObject) => {
    const approval = await held(principal, name, args);

    const owner = routerClientFor({
      kind: "session",
      session: fakeSession({ userId: fixture.userId }),
    });

    await owner.approvals.approve({ approval, workspace: fixture.slug });
    const read = approvalAnswer.parse(await ok(principal, "approvals_get", { approval }));

    return read.approval.run.result;
  };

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

  const checkIndustries = (options: readonly SelectOption[]) =>
    alterSalesSample(
      fixture.organizationId,
      `ALTER TABLE companies DROP CONSTRAINT companies_industry_check;
ALTER TABLE companies ADD CONSTRAINT companies_industry_check
  CHECK (industry IN (${options.map(({ value }) => `'${value}'`).join(", ")})) NOT VALID`,
      { "companies.industry": { options, type: "select" } },
    );

  before(async () => {
    fixture = await createTestWorkspace("Dana");
    await connectSalesSample(fixture.organizationId);
    copilot = await agentPrincipal(fixture.organizationId, fixture.userId, "owner");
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
        dataSources: z.array(z.object({ name: z.string(), objects: z.array(z.string()) })),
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
    assert.equal(source?.name, "Sales");
    assert.equal(people?.dataSource, source?.name);
    assert.deepEqual(source?.objects, ["companies", "people", "deals"]);
    assert.deepEqual(described.filterOperators.boolean, ["eq", "ne"]);
    assert.match(described.dateFilters, /use isBetween with explicit dates/u);
    assert.deepEqual(described.actions, []);

    const schemaReader = z
      .object({ actions: z.unknown().optional() })
      .parse(await ok(testKeyPrincipal(fixture, "read"), "workspace_describe"));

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

    assert.deepEqual(labels(software), [
      "Acme Corp",
      "Fernwood Analytics",
      "Lumen Video",
      "Keystone Identity",
      "Cirrus Cloud",
    ]);
    const [acme] = software.records;
    assert.equal(acme?.values.domain, "acme.example");
    assert.equal(
      acme?.url,
      `${ORIGIN}/${fixture.slug}/objects/companies/${encodeURIComponent(acme?.id ?? "")}`,
    );

    const big = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "employees", operator: "gt", value: 800 }] },
        object: "companies",
        sorts: [{ attributeId: "employees", direction: "desc" }],
      }),
    );

    assert.deepEqual(labels(big), [
      "Summit Electronics",
      "Ironbridge Logistics",
      "Sugarloaf Sweets",
      "Globex",
    ]);

    const first = pageSchema.parse(
      await ok(copilot, "records_list", {
        attributeIds: ["email"],
        limit: 2,
        object: "people",
        sorts: [{ attributeId: "name", direction: "asc" }],
      }),
    );

    assert.deepEqual(labels(first), ["Aisha Rahman", "Amara Obi"]);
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

    assert.deepEqual(labels(second), ["Ava Patel", "Ben Carter"]);
    assert.ok(first.total);
    assert.equal(second.total, null);

    const searched = pageSchema.parse(
      await ok(copilot, "records_list", { object: "people", search: "rossi" }),
    );

    assert.deepEqual(labels(searched), ["Maya Rossi"]);

    const reference = z
      .object({ id: z.string(), label: z.string() })
      .parse(searched.records[0]?.values.company);

    assert.equal(reference.label, "Globex");

    const page = pageSchema.parse(await ok(copilot, "records_list", { object: "people" }));
    assert.ok(page.records.length <= 20);
    assert.match(
      await refused(copilot, "records_list", { limit: 51, object: "people" }),
      /^Invalid input for records_list: limit: /u,
    );
  });

  test("a misnamed key is refused with the inputs the tool takes, never dropped to run another query", async () => {
    assert.match(
      await refused(copilot, "records_list", { filters: { conditions: [] }, object: "people" }),
      /^Invalid input for records_list: Unrecognized key: "filters"\. It takes .*\bfilter\b/u,
    );
  });

  test("a condition without its value is refused, by a read and a view alike: nothing lists every record", async () => {
    const forgotten = { attributeId: "industry", operator: "eq" };
    const blank = { attributeId: "name", operator: "iLike", value: "" };
    const retail = { attributeId: "industry", operator: "eq", value: "retail" };
    assert.equal(
      await refused(copilot, "records_list", {
        filter: { conditions: [forgotten] },
        object: "companies",
      }),
      "Invalid input for records_list: filter.conditions.0.value: industry eq needs a value",
    );
    assert.equal(
      await refused(copilot, "records_aggregate", {
        filter: { conditions: [retail, blank] },
        measures: [{ fn: "count" }],
        object: "companies",
      }),
      "Invalid input for records_aggregate: filter.conditions.1.value: name iLike needs a value",
    );
    assert.equal(
      await refused(copilot, "views_create", {
        config: { filter: { conditions: [blank, retail] } },
        name: "Blank name",
        object: "companies",
      }),
      "Invalid input for views_create: config.filter.conditions.0.value: name iLike needs a value",
    );
    await ok(copilot, "views_create", {
      config: { filter: { conditions: [retail] } },
      name: "Retail only",
      object: "companies",
    });
    assert.equal(
      await refused(copilot, "views_update", {
        config: { filter: { conditions: [retail, forgotten] } },
        object: "companies",
        view: "Retail only",
      }),
      "Invalid input for views_update: config.filter.conditions.1.value: industry eq needs a value",
    );
    await ok(copilot, "views_delete", { object: "companies", view: "Retail only" });
  });

  test("refusals and invalid values come back as tool errors saying what to fix", async () => {
    assert.match(
      await refused(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "revenue", operator: "gt", value: "1" }] },
        object: "companies",
      }),
      /^Companies has no field "revenue"\. Its fields: name, id,/u,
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
    const ava = await idOf("people", "Ava Patel");
    assert.match(
      await refused(copilot, "records_update", {
        object: "people",
        records: [{ recordId: ava, values: { company: "Acme Corp" } }],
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
      /no field "nickname"/u,
    );
    assert.match(
      await refused(testKeyPrincipal(fixture, "read"), "records_create", {
        object: "deals",
        records: [{ values: { name: "Nope" } }],
      }),
      /^This key doesn't have the Write scope \(write\)\./u,
    );
    assert.match(
      await refused(testKeyPrincipal(fixture, "read"), "layouts_update", {
        ops: [{ op: "reset" }],
        surface: "shell",
      }),
      /^This key doesn't have the Write scope \(write\)\./u,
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
              company: initech,
              email: "sam@initech.example",
              job_title: "CFO",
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
        records: [{ recordId: samId, values: { job_title: "CEO" } }],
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
        entries: z.array(
          z.object({
            actor: z.string(),
            agentSession: z.string().optional(),
            changes: z
              .record(z.string(), z.object({ after: z.json(), before: z.json().optional() }))
              .optional(),
            kind: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "activity_list", { object: "people", recordId: samId }));

    const session = copilot.kind === "agent" ? copilot.agentSessionId : null;

    assert.deepEqual(
      events.entries.map((event) => [event.kind, event.actor, event.agentSession]),
      [
        ["record_updated", "Copilot (agent)", session],
        ["record_created", "Copilot (agent)", session],
      ],
    );
    assert.deepEqual(events.entries[0]?.changes?.job_title, { after: "CEO", before: "CFO" });

    const related = z
      .object({
        related: z.array(
          z.object({
            object: z.string(),
            records: z.array(
              z.object({ label: z.string().nullable(), url: z.string().nullable() }),
            ),
            total: z.object({ count: z.number(), kind: z.string() }),
            via: z.string(),
          }),
        ),
      })
      .parse(await ok(copilot, "records_related", { object: "companies", recordId: initech }));

    const people = related.related.find((group) => group.object === "people");
    assert.equal(people?.via, "company");
    assert.deepEqual(people?.records.map((record) => record.label).toSorted(), [
      "Leila Karimi",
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
        await ok(testKeyPrincipal(fixture, "write"), "records_create", {
          object: "deals",
          records: [{ values: { name: "One" } }, { values: { name: "Two" } }],
        }),
      );

    assert.deepEqual(
      batch.records.map((record) => record.label),
      ["One", "Two"],
    );
    assert.equal(batch.count, 2);

    const keyEvents = z.object({ entries: z.array(z.object({ actor: z.string() })) }).parse(
      await ok(copilot, "activity_list", {
        object: "deals",
        recordId: batch.records[0]?.id ?? "",
      }),
    );

    assert.deepEqual(
      keyEvents.entries.map((event) => event.actor),
      ["Test key (api_key)"],
    );

    const deleted = z
      .strictObject({ activityIds: z.array(z.string()), deleted: z.number() })
      .parse(
        await approvedAnswer(copilot, "records_delete", { object: "people", recordIds: [samId] }),
      );

    assert.equal(deleted.deleted, 1);
    assert.equal(deleted.activityIds.length, 1, "the delete logged its entry");
    assert.match(
      await refused(copilot, "records_get", { object: "people", recordId: samId }),
      /^No person with id /u,
    );
  });

  test("a write whose activity can't be logged is saved all the same", async () => {
    const created = await withAppTrigger(
      activityTable,
      fixture.organizationId,
      REFUSE_FOR_GOOD,
      () =>
        ok(copilot, "records_create", {
          object: "deals",
          records: [{ values: { name: "Unlogged" } }],
        }),
    );

    const { activityIds, record } = z
      .strictObject({ activityIds: z.array(z.string()), object: z.string(), record: recordSchema })
      .parse(created);

    assert.deepEqual(activityIds, [], "nothing was logged, so nothing can be undone");
    assert.equal(record.values.name, "Unlogged");
  });

  test("a write that fails on our side is a tool error naming the write the server log names", async (t) => {
    const logged = t.mock.method(console, "error", () => {});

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
        await ok(copilot, "records_update", {
          object: "deals",
          records: ids.map((recordId, index) => ({ recordId, values: { name: `Bulk ${index}!` } })),
        }),
      );

    assert.equal(updated.count, 130);
    assert.equal(updated.records.length, 100);
    assert.equal(updated.more, "30 more records were saved too.");
    assert.ok(JSON.stringify(updated).length < MAX_READ_RESULT_CHARS);
    await approvedAnswer(copilot, "records_delete", { object: "deals", recordIds: ids });
  });

  test("a read too large to return is a tool error asking for less, never cut JSON", async () => {
    const slugs = Array.from({ length: 35 }, (_, index) => `part_${index}`);
    await alterSalesSample(
      fixture.organizationId,
      `CREATE TABLE essays (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, ${slugs.map((slug) => `${slug} text`).join(", ")})`,
      Object.fromEntries(slugs.map((slug) => [`essays.${slug}`, { type: "long_text" as const }])),
    );
    const wide = { object: { slug: "essays" } };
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

    assert.match(
      message,
      /^The result of records_get is too large to return \(\d[\d,]+ characters\)\. Ask for less: fewer fields \(attributeIds\)\. Nothing was cut or skipped\.$/u,
    );

    const narrowed = z.object({ record: recordSchema }).parse(
      await ok(copilot, "records_get", {
        attributeIds: slugs.slice(0, 5),
        object: wide.object.slug,
        recordId: created.record.id,
      }),
    );

    assert.deepEqual(Object.keys(narrowed.record.values).toSorted(), slugs.slice(0, 5));
    assert.equal(narrowed.record.label, "Long");
    assert.equal(narrowed.record.values[slugs[0] ?? ""], "x".repeat(2500));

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
    const password = `pw-${randomUUID()}`;

    const connection = {
      database: "nowhere",
      host: "127.0.0.1",
      kind: "postgres",
      password,
      port: 1,
      sslMode: "disable",
      username: "nobody",
    };

    const created = await outcomeOf(copilot, "data_sources_create", {
      connection,
      name: "Nowhere",
    });

    assert.doesNotMatch(created.text, new RegExp(password, "u"));

    const tested = await outcomeOf(copilot, "data_sources_test_connection", { connection });
    assert.doesNotMatch(tested.text, new RegExp(password, "u"));
  });

  test("plugin actions say why they can't run", async () => {
    assert.deepEqual(await ok(copilot, "plugins_list_actions", { object: "companies" }), {
      actions: [],
    });
    assert.match(
      await refused(copilot, "plugins_run_action", {
        actionId: "web-search",
        input: { query: "dataembed" },
        pluginId: "web-search",
      }),
      /^Web search has no action "web-search"\.$/u,
    );
    assert.match(
      await refused(copilot, "plugins_run_action", {
        actionId: "nope",
        pluginId: "no-such-plugin",
      }),
      /No plugin "no-such-plugin"/u,
    );
  });

  test("invitations and new keys wait for approval; the agent that asked reads what they answered", async () => {
    const email = `${randomUUID()}@example.com`;

    const invited = z
      .object({ invitation: z.object({ email: z.string(), id: z.string(), url: z.string() }) })
      .parse(await approvedAnswer(copilot, "workspace_invite", { email, role: "member" }));

    assert.equal(invited.invitation.email, email);
    assert.equal(invited.invitation.url, `${APP_URL}/invite/${invited.invitation.id}`);

    const listedOf = async () =>
      z
        .object({
          invitations: z.array(
            z.object({ email: z.string(), status: z.string(), url: z.string().optional() }),
          ),
        })
        .parse(await ok(copilot, "workspace_invitations"))
        .invitations.find((invitation) => invitation.email === email);

    assert.deepEqual(await listedOf(), {
      email,
      status: "open",
      url: `${APP_URL}/invite/${invited.invitation.id}`,
    });
    await db
      .update(invitationTable)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitationTable.id, invited.invitation.id));
    assert.deepEqual(await listedOf(), { email, status: "expired" });
    await approvedAnswer(copilot, "workspace_revoke_invitation", { email });

    const minted = z
      .object({
        apiKey: z.object({ issuedByName: z.string().nullable(), scope: z.literal("read") }),
        token: z.string().startsWith("de_"),
      })
      .parse(
        await approvedAnswer(copilot, "api_keys_create", { name: "Agent's key", scope: "read" }),
      );

    assert.equal(minted.apiKey.issuedByName, "Copilot");
    assert.match(findAgentTool("api_keys_create")?.description ?? "", /store it now/u);
    await approvedAnswer(copilot, "api_keys_revoke", { key: "Agent's key" });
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
    assert.match(
      await refused(copilot, "views_delete", { object: "people", view: "Agents view" }),
      /People has no view "Agents view"\. Its views: .*Agent view/u,
    );
    await ok(copilot, "views_delete", { object: "people", view: " agent  VIEW " });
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
        name: "Stages",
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
      await ok(copilot, "views_update", { object: "deals", type: "table", view: "Stages" }),
    );

    assert.deepEqual([table.view.type, table.view.options], ["table", {}]);

    const back = presented.parse(
      await ok(copilot, "views_update", {
        object: "deals",
        type: "kanban/board",
        view: "Stages",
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
    await ok(copilot, "views_delete", { object: "deals", view: "Stages" });
  });

  test("view and layout writes return the activityIds activity_undo takes", async () => {
    const written = z.object({ activityIds: z.array(z.string()).min(1) });
    const undone = z.strictObject({ activityIds: z.array(z.string()).min(1) });

    const created = written
      .extend({ view: z.object({ id: z.string() }) })
      .parse(await ok(copilot, "views_create", { name: "Undoable", object: "people" }));

    const tall = written
      .extend({ view: z.object({ config: z.object({ rowHeight: z.string() }) }) })
      .parse(
        await ok(copilot, "views_update", {
          config: { rowHeight: "tall" },
          object: "people",
          view: "Undoable",
        }),
      );

    assert.equal(tall.view.config.rowHeight, "tall");
    undone.parse(await ok(copilot, "activity_undo", { activityIds: tall.activityIds }));

    const views = z
      .object({
        views: z.array(z.object({ config: z.object({ rowHeight: z.string() }), id: z.string() })),
      })
      .parse(await ok(copilot, "objects_get", { object: "people" }));

    assert.equal(
      views.views.find((candidate) => candidate.id === created.view.id)?.config.rowHeight,
      "short",
      "the undo put everyone's row height back",
    );
    await ok(copilot, "views_delete", { object: "people", view: "Undoable" });

    const home = z
      .object({ slots: z.record(z.string(), z.array(z.object({ id: z.string() }))) })
      .parse(await ok(copilot, "layouts_get", { surface: "home" }));

    const [first] = Object.values(home.slots).flat();
    assert.ok(first, "the home page has a section");

    const hidden = written.extend({ customized: z.object({ me: z.boolean() }) }).parse(
      await ok(copilot, "layouts_update", {
        ops: [{ id: first.id, op: "hide" }],
        surface: "home",
      }),
    );

    assert.equal(hidden.customized.me, true);
    undone.parse(await ok(copilot, "activity_undo", { activityIds: hidden.activityIds }));

    const restored = z
      .object({ customized: z.object({ me: z.boolean() }) })
      .parse(await ok(copilot, "layouts_get", { surface: "home" }));

    assert.equal(restored.customized.me, false, "the undo put the section back");
  });

  test("long text: lists and write results cut it and say so; records_get reads it whole", async () => {
    await addSalesColumn(fixture.organizationId, "companies", "notes text", { type: "long_text" });
    const long = `${"Pricing tiers and renewal terms. ".repeat(145)}Discuss the 12% discount.`;

    try {
      const created = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_create", {
          object: "companies",
          records: [{ values: { name: "Longform", notes: long } }],
        }),
      );

      const { id } = created.record;
      assert.equal(created.record.truncated?.notes, long.length);
      assert.ok(String(created.record.values.notes).length <= 300);

      const listed = pageSchema.parse(
        await ok(copilot, "records_list", {
          filter: { conditions: [{ attributeId: "name", operator: "eq", value: "Longform" }] },
          object: "companies",
        }),
      );

      assert.equal(listed.records[0]?.truncated?.notes, long.length);

      const read = z
        .object({ record: recordSchema })
        .parse(await ok(copilot, "records_get", { object: "companies", recordId: id }));

      assert.equal(read.record.values.notes, long);
      assert.equal(read.record.truncated, undefined);

      const narrow = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_get", {
          attributeIds: ["notes"],
          object: "companies",
          recordId: id,
        }),
      );

      assert.deepEqual(Object.keys(narrow.record.values), ["notes"]);
      assert.equal(narrow.record.label, "Longform");
      await ok(copilot, "records_update", {
        object: "companies",
        records: [{ recordId: id, values: { notes: `${long} Signed.` } }],
      });

      const events = z
        .object({
          entries: z.array(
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
        .parse(await ok(copilot, "activity_list", { object: "companies", recordId: id }));

      assert.deepEqual(events.entries[0]?.changes?.notes?.truncated, {
        after: long.length + 8,
        before: long.length,
      });

      assert.match(findAgentTool("records_update")?.description ?? "", /[Nn]ever write back/u);

      await approvedAnswer(copilot, "records_delete", { object: "companies", recordIds: [id] });
    } finally {
      await dropSalesColumn(fixture.organizationId, "companies", "notes");
    }
  });

  test("approvals_list shortens what each change asked and says so; approvals_get reads it whole", async () => {
    const heldDeletes = await Promise.all(
      Array.from({ length: 3 }, () =>
        held(copilot, "records_delete", {
          object: "deals",
          recordIds: Array.from({ length: 500 }, () => randomUUID()),
        }),
      ),
    );

    const { approvals } = z
      .object({ approvals: z.array(z.object({ id: z.string() }).loose()) })
      .parse(await ok(copilot, "approvals_list", { status: "pending" }));

    const shortened = z.object({
      input: z.object({ recordIds: z.array(z.string()) }),
      truncated: z.object({ input: z.number() }),
    });

    for (const id of heldDeletes) {
      const approval = shortened.parse(approvals.find((one) => one.id === id));
      assert.equal(approval.input.recordIds.at(-1), "… 475 more");
      assert.ok(approval.truncated.input > 500 * 36);
    }

    const [first = ""] = heldDeletes;

    const whole = z
      .object({ approval: z.object({ input: z.object({ recordIds: z.array(z.uuid()) }) }) })
      .parse(await ok(copilot, "approvals_get", { approval: first }));

    assert.equal(whole.approval.input.recordIds.length, 500);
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
        dataSource: "Sales",
        name: "People",
        slug: "people",
      },
    );
  });

  test("objects_list says a table sync is under way, and nothing of one otherwise", async () => {
    const listing = z.object({ syncing: z.boolean().optional() });
    assert.equal(listing.parse(await ok(copilot, "objects_list")).syncing, undefined);

    const source = await db.query.dataSource.findFirst({
      where: { organizationId: fixture.organizationId },
    });

    assert.ok(source);
    const attempt = await startSync(source, "asked");
    assert.ok(attempt);
    assert.equal(listing.parse(await ok(copilot, "objects_list")).syncing, true);
    await recordHealth(attempt.source, { kind: "synced", startedAt: attempt.startedAt });
    assert.equal(listing.parse(await ok(copilot, "objects_list")).syncing, undefined);
  });

  test("records_search finds a record by name, with its absolute link", async () => {
    const globex = await idOf("companies", "Globex");

    const found = z
      .object({
        results: z.array(
          z.strictObject({
            id: z.string(),
            label: z.string(),
            object: z.string(),
            url: z.string(),
          }),
        ),
        skipped: z.array(z.string()).optional(),
      })
      .parse(await ok(copilot, "records_search", { object: "companies", query: "Globex" }));

    assert.deepEqual(found.results, [
      {
        id: globex,
        label: "Globex",
        object: "companies",
        url: `${ORIGIN}/${fixture.slug}/objects/companies/${encodeURIComponent(globex)}`,
      },
    ]);
  });

  test("records filter by the record a reference points at", async () => {
    const globex = await idOf("companies", "Globex");

    const people = pageSchema.parse(
      await ok(copilot, "records_list", {
        filter: { conditions: [{ attributeId: "company", operator: "eq", value: globex }] },
        object: "people",
      }),
    );

    assert.deepEqual(labels(people), ["Maya Rossi", "George Adams"]);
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

    const updated = z
      .object({
        attribute: z.object({
          config: z.object({
            options: z.array(
              z.object({ color: selectOptionColorSchema, label: z.string(), value: z.string() }),
            ),
          }),
        }),
      })
      .parse(
        await ok(copilot, "attributes_update", {
          attribute: "industry",
          config: {},
          object: "companies",
        }),
      );

    const industry: SelectOption[] = updated.attribute.config.options;

    try {
      await checkIndustries(industry.filter((option) => option.value !== "retail"));

      const page = pageSchema.parse(
        await ok(copilot, "records_list", { object: "companies", viewId: view.id }),
      );

      assert.deepEqual(labels(page), [
        "Acme Corp",
        "Fernwood Analytics",
        "Lumen Video",
        "Keystone Identity",
        "Cirrus Cloud",
      ]);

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
      await checkIndustries(industry);
      await ok(copilot, "views_delete", { object: "companies", view: "Software and retail" });
    }
  });

  test("the overview shortens a long option list and says so; the object's own description tells all", async () => {
    const options: SelectOption[] = Array.from({ length: 40 }, (_, index) => ({
      color: "blue",
      label: `Stage ${index + 1}`,
      value: `stage_${index + 1}`,
    }));

    await addSalesColumn(
      fixture.organizationId,
      "deals",
      `pipeline_step text CHECK (pipeline_step IN (${options.map(({ value }) => `'${value}'`).join(", ")}))`,
      { options, type: "select" },
    );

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
      await dropSalesColumn(fixture.organizationId, "deals", "pipeline_step");
    }
  });

  test("a column's AI prompt is described: shortened in the overview, whole for its object", async () => {
    const prompt = `How many people work at {{name}}? ${"Count contractors too. ".repeat(20)}`;

    const attribute = await addSalesColumn(
      fixture.organizationId,
      "deals",
      "headcount_guess integer",
    );

    await updateAttribute(fixture.workspace, {
      attribute: attribute.id,
      config: { ai: { prompt } },
      object: "deals",
    });

    const attributeSchema = z.object({
      aiPrompt: z.string(),
      slug: z.string(),
      truncated: z.array(z.string()).optional(),
    });

    const guessOf = (described: JsonValue) =>
      z
        .object({ objects: z.array(z.object({ attributes: z.array(z.json()), slug: z.string() })) })
        .parse(described)
        .objects.find((object) => object.slug === "deals")
        ?.attributes.map((one) => attributeSchema.safeParse(one).data)
        .find((one) => one?.slug === "headcount_guess");

    try {
      const overview = guessOf(await ok(copilot, "workspace_describe"));
      assert.ok(overview && overview.aiPrompt.length < prompt.trim().length);
      assert.deepEqual(overview.truncated, ["aiPrompt"]);
      const one = guessOf(await ok(copilot, "workspace_describe", { object: "deals" }));
      assert.equal(one?.aiPrompt, prompt.trim());
      assert.equal(one?.truncated, undefined);
    } finally {
      await dropSalesColumn(fixture.organizationId, "deals", "headcount_guess");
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

  test("activity_list tells what a value written is based on: model, sources, evidence and reasoning", async () => {
    await addSalesColumn(fixture.organizationId, "companies", "segment text");

    try {
      const acme = await idOf("companies", "Acme Corp");

      const provenance = {
        evidence: "Acme sells developer tools to engineering teams.",
        model: "claude-review",
        reasoning: "The description says developer tools.",
        sources: [{ title: "Acme", url: "https://acme.example" }],
      };

      await ok(copilot, "records_update", {
        object: "companies",
        records: [
          {
            provenance: { segment: provenance },
            recordId: acme,
            values: { segment: "Developer tools" },
          },
        ],
      });

      const { entries: events } = z
        .object({ entries: z.array(z.object({ changes: z.record(z.string(), z.json()) }).loose()) })
        .parse(
          await ok(copilot, "activity_list", { limit: 1, object: "companies", recordId: acme }),
        );

      assert.deepEqual(events[0]?.changes.segment, {
        after: "Developer tools",
        before: null,
        provenance,
      });
    } finally {
      await dropSalesColumn(fixture.organizationId, "companies", "segment");
    }
  });

  test("activity_list tells a value set again apart from a change, and a record's first values from both", async () => {
    await addSalesColumn(fixture.organizationId, "people", "summary text");

    try {
      const created = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_create", {
          object: "people",
          records: [{ values: { job_title: null, name: "Kim Park" } }],
        }),
      );

      const recordId = created.record.id;
      const later = { recordId, values: { summary: "Later" } };
      await ok(copilot, "records_update", { object: "people", records: [later] });
      await ok(copilot, "records_update", { object: "people", records: [later] });
      await ok(copilot, "records_update", {
        object: "people",
        records: [{ ...later, provenance: { summary: { evidence: "Checked again." } } }],
      });

      const events = z
        .object({
          entries: z.array(
            z.object({
              changes: z.record(z.string(), z.json()).optional(),
              kind: z.string(),
            }),
          ),
        })
        .parse(await ok(copilot, "activity_list", { object: "people", recordId }));

      assert.deepEqual(
        events.entries.map((event) => [event.kind, event.changes ?? null]),
        [
          [
            "record_updated",
            {
              summary: {
                after: "Later",
                provenance: { evidence: "Checked again." },
                setAgain: true,
              },
            },
          ],
          ["record_updated", { summary: { after: "Later", before: null } }],
          ["record_created", { job_title: { after: null }, name: { after: "Kim Park" } }],
        ],
      );
    } finally {
      await dropSalesColumn(fixture.organizationId, "people", "summary");
    }
  });

  test("activity_list names a cleared edit's fields, never its values, and who undid an edit", async () => {
    await addSalesColumn(fixture.organizationId, "people", "summary text");

    try {
      const created = z.object({ record: recordSchema }).parse(
        await ok(copilot, "records_create", {
          object: "people",
          records: [{ values: { name: "Lee Ray" } }],
        }),
      );

      const recordId = created.record.id;

      const write = (summary: string) =>
        ok(copilot, "records_update", {
          object: "people",
          records: [{ recordId, values: { summary } }],
        });

      await write("Old");
      await write("New");

      const listed = z.object({
        entries: z.array(
          z.object({
            changes: z.unknown().optional(),
            cleared: z.literal(true).optional(),
            fields: z.array(z.string()).optional(),
            id: z.string(),
            kind: z.string(),
            reverts: z.string().optional(),
            setAgain: z.unknown().optional(),
            undo: z.json(),
          }),
        ),
      });

      const first = listed.parse(
        await ok(copilot, "activity_list", { object: "people", recordId }),
      );

      const [newest, old] = first.entries;
      assert.ok(newest && old);
      await ok(copilot, "activity_undo", { activityIds: [newest.id] });
      await db
        .update(activityTable)
        .set({ createdAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) })
        .where(eq(activityTable.id, old.id));
      await clearOldActivityValues();
      const then = listed.parse(await ok(copilot, "activity_list", { object: "people", recordId }));
      const undoneBy = then.entries.find((entry) => entry.reverts === newest.id);
      assert.ok(undoneBy, "the undo's own entry");
      const undone = then.entries.find((entry) => entry.id === newest.id);
      assert.deepEqual(
        z.object({ by: z.object({ id: z.string() }), state: z.string() }).parse(undone?.undo),
        {
          by: { id: undoneBy.id },
          state: "undone",
        },
      );
      const cleared = then.entries.find((entry) => entry.id === old.id);
      assert.deepEqual(
        [cleared?.cleared, cleared?.fields, cleared?.changes, cleared?.setAgain],
        [true, ["summary"], undefined, undefined],
      );
      assert.deepEqual(z.object({ code: z.string(), state: z.string() }).parse(cleared?.undo), {
        code: "cleared",
        state: "refused",
      });
    } finally {
      await dropSalesColumn(fixture.organizationId, "people", "summary");
    }
  });

  test("activity_list pages up to 100 events, as the app's timeline shows", async () => {
    const acme = await idOf("companies", "Acme Corp");
    await ok(copilot, "activity_list", { limit: 100, object: "companies", recordId: acme });
    assert.match(
      await refused(copilot, "activity_list", { limit: 101, object: "companies", recordId: acme }),
      /^Invalid input for activity_list: limit: /u,
    );
  });
});
