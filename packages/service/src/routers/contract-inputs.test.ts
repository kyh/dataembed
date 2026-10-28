// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { SCOPE_IDS } from "@repo/contract/access";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";

import { ensureWorkspace } from "../crm/bootstrap";
import { hasCode } from "../plugins/testing";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * The model-friendly inputs, through the router (so the contract parses them first): attributes
 * named by id, slug or label and stored by id; filter values coerced; the label attribute always
 * returned; config updates merged into what is stored; whole-list reorders; references by target
 * object; all-or-nothing batch creates.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const idOf = (ids: Map<string, string>, slug: string) => {
  const id = ids.get(slug);
  assert.ok(id, slug);
  return id;
};

/** A row's value of the companies' name attribute. */
const nameOf = (row: RecordRow, ids: Map<string, string>) => String(row.values[idOf(ids, "name")]);

describe("model-friendly inputs through the router", { skip }, () => {
  let fixture: TestWorkspace;
  let client: ReturnType<typeof routerClientFor>;

  /** An object's attribute ids by slug. */
  const idsOf = async (object: string) => {
    const { attributes } = await client.objects.get({ object });
    return new Map(attributes.map((attribute) => [attribute.slug, attribute.id]));
  };

  const companyNames = async () => {
    const ids = await idsOf("companies");
    const { rows } = await client.records.list({
      attributeIds: ["name"],
      limit: 200,
      object: "companies",
    });
    return rows.map((row) => nameOf(row, ids)).toSorted();
  };

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await ensureWorkspace(fixture.organizationId);
    client = routerClientFor({
      key: {
        creatorId: fixture.userId,
        creatorRole: "owner",
        expiresAt: null,
        id: randomUUID(),
        name: "Agent",
        organizationId: fixture.organizationId,
        scopes: [...SCOPE_IDS],
      },
      kind: "api_key",
    });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records name attributes by id, slug or label; values come back by id, with the label", async () => {
    const ids = await idsOf("companies");
    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [idOf(ids, "employees")]: 300, Industry: "retail", name: "Initech" } }],
    });
    assert.ok(created);
    const page = await client.records.list({
      attributeIds: ["Employees"],
      // A number where the filter takes text: coerced.
      filter: { conditions: [{ attributeId: "employees", operator: "gte", value: 300 }] },
      object: "companies",
      sorts: [{ attributeId: "Name", direction: "asc" }],
    });
    assert.ok(page.rows.length >= 2);
    assert.ok(page.rows.some((row) => row.id === created.id));
    const names = page.rows.map((row) => nameOf(row, ids));
    assert.deepEqual(names, names.toSorted());
    for (const row of page.rows) {
      assert.deepEqual(
        Object.keys(row.values).toSorted(),
        [idOf(ids, "employees"), idOf(ids, "name")].toSorted(),
        "the requested attribute and the label attribute",
      );
      assert.ok(Number(row.values[idOf(ids, "employees")]) >= 300);
    }
    const { record } = await client.records.get({ object: "companies", recordId: created.id });
    assert.equal(record.values[idOf(ids, "industry")], "retail");
  });

  test("an attribute named twice, or by a name it doesn't have, is refused with the slugs", async () => {
    const ids = await idsOf("companies");
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { [idOf(ids, "name")]: "B", name: "A" } }],
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message === "Name is given more than once.",
    );
    await assert.rejects(
      client.records.list({ attributeIds: ["revenue"], object: "companies" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.startsWith(
          'Companies has no attribute "revenue". Its attributes: name, domain, description, industry, employees, annual_revenue',
        ),
    );
  });

  test("a batch create is all or nothing", async () => {
    const ids = await idsOf("companies");
    const existing = await companyNames();
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { name: "Kept?" } }, { values: { employees: "lots", name: "Bad" } }],
      }),
      hasCode("BAD_REQUEST"),
    );
    assert.deepEqual(await companyNames(), existing, "neither record was created");
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: Array.from({ length: MAX_CREATE_RECORDS + 1 }, () => ({ values: {} })),
      }),
      hasCode("BAD_REQUEST"),
    );
    const { records } = await client.records.create({
      object: "companies",
      records: [{ values: { name: "First" } }, { values: { name: "Second" } }],
    });
    assert.deepEqual(
      records.map((record) => nameOf(record, ids)),
      ["First", "Second"],
    );
    assert.deepEqual(await companyNames(), [...existing, "First", "Second"].toSorted());
  });

  test("a view's config update merges: a filter change keeps the columns", async () => {
    const ids = await idsOf("companies");
    const { view } = await client.views.create({
      config: { columns: [{ attributeId: "name" }, { attributeId: "Employees", width: 120 }] },
      name: "Big companies",
      object: "companies",
    });
    const { view: filtered } = await client.views.update({
      config: {
        filter: { conditions: [{ attributeId: "employees", operator: "gt", value: 100 }] },
      },
      object: "companies",
      view: "Big companies",
    });
    assert.deepEqual(filtered.config.columns, [
      { attributeId: idOf(ids, "name"), hidden: false },
      { attributeId: idOf(ids, "employees"), hidden: false, width: 120 },
    ]);
    assert.deepEqual(filtered.config.filter, {
      conditions: [{ attributeId: idOf(ids, "employees"), operator: "gt", value: "100" }],
      join: "and",
    });
    const { view: joined } = await client.views.update({
      config: { filter: { join: "or" } },
      object: "companies",
      view: view.id,
    });
    assert.equal(joined.config.filter.conditions.length, 1, "a join change keeps the conditions");
  });

  test("an attribute's config update merges: a new prompt keeps the output type", async () => {
    const { attribute } = await client.attributes.create({
      config: {
        plugin: { options: ["SMB", "Enterprise"], outputType: "select", prompt: "Which segment?" },
      },
      label: "Segment",
      object: "companies",
      type: "ai-enrich/ai",
    });
    const { attribute: updated } = await client.attributes.update({
      attribute: "segment",
      config: { plugin: { prompt: "Which market segment?" } },
      object: "companies",
    });
    assert.equal(updated.id, attribute.id);
    assert.deepEqual(updated.config.plugin, {
      ...attribute.config.plugin,
      prompt: "Which market segment?",
    });
  });

  test("reordering names every attribute; a reference names its target object", async () => {
    const { attributes } = await client.objects.get({ object: "people" });
    await assert.rejects(
      client.attributes.reorder({ attributes: ["name", "email"], object: "people" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.startsWith("Name every attribute of People in its new order:"),
    );
    const reversed = attributes.map((attribute) => attribute.slug).toReversed();
    await client.attributes.reorder({ attributes: reversed, object: "people" });
    const reordered = await client.objects.get({ object: "people" });
    assert.deepEqual(
      reordered.attributes.map((attribute) => attribute.slug),
      reversed,
    );

    const people = await client.objects.get({ object: "people" });
    const { attribute: buyer } = await client.attributes.create({
      config: { reference: { targetObject: "people" } },
      label: "Buyer",
      object: "deals",
      type: "record_reference",
    });
    assert.equal(buyer.config.reference?.targetObjectId, people.object.id);
  });

  test("an object's label attribute is named by slug", async () => {
    const ids = await idsOf("companies");
    const { object } = await client.objects.update({
      labelAttribute: "domain",
      object: "companies",
    });
    assert.equal(object.labelAttributeId, idOf(ids, "domain"));
    const { object: back } = await client.objects.update({
      labelAttribute: "Name",
      object: "companies",
    });
    assert.equal(back.labelAttributeId, idOf(ids, "name"));
  });
});
