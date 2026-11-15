// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";

import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addSalesColumn,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  testKeyPrincipal,
} from "../testing/workspace-fixture";

const idOf = (ids: Map<string, string>, slug: string) => {
  const id = ids.get(slug);
  assert.ok(id, slug);
  return id;
};

const nameOf = (row: RecordRow, ids: Map<string, string>) => String(row.values[idOf(ids, "name")]);

describe("model-friendly inputs through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let client: ReturnType<typeof routerClientFor>;

  const idsOf = async (object: string) => {
    const { attributes } = await client.objects.get({ object, workspace: fixture.slug });
    return new Map(attributes.map((attribute) => [attribute.slug, attribute.id]));
  };

  const companyNames = async () => {
    const ids = await idsOf("companies");
    const { rows } = await client.records.list({
      attributeIds: ["name"],
      limit: 200,
      object: "companies",
      workspace: fixture.slug,
    });
    return rows.map((row) => nameOf(row, ids)).toSorted();
  };

  const relabelCompanyField = (attribute: string, label: string) =>
    client.attributes.update({ attribute, label, object: "companies", workspace: fixture.slug });

  const createCompany = (values: Record<string, string>) =>
    client.records.create({ object: "companies", records: [{ values }], workspace: fixture.slug });

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesSample(fixture.organizationId);
    client = routerClientFor(testKeyPrincipal(fixture, "admin"));
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records name attributes by id or slug; values come back by id, with the label", async () => {
    const ids = await idsOf("companies");
    const {
      records: [created],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [idOf(ids, "employees")]: 300, industry: "retail", name: "Initech" } }],
      workspace: fixture.slug,
    });
    assert.ok(created);
    const page = await client.records.list({
      attributeIds: ["employees"],
      // A number where the filter takes text: coerced.
      filter: { conditions: [{ attributeId: "employees", operator: "gte", value: 300 }] },
      object: "companies",
      sorts: [{ attributeId: "name", direction: "asc" }],
      workspace: fixture.slug,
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
    const { record } = await client.records.get({
      object: "companies",
      recordId: created.id,
      workspace: fixture.slug,
    });
    assert.equal(record.values[idOf(ids, "industry")], "retail");
  });

  test("an attribute named twice, or by a name it doesn't have, is refused with the slugs", async () => {
    const ids = await idsOf("companies");
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { [idOf(ids, "name")]: "B", name: "A" } }],
        workspace: fixture.slug,
      }),
      { code: "BAD_REQUEST", message: "Name is given more than once." },
    );
    await assert.rejects(
      client.records.list({
        attributeIds: ["revenue"],
        object: "companies",
        workspace: fixture.slug,
      }),
      {
        code: "BAD_REQUEST",
        message:
          /^Companies has no field "revenue"\. Its fields: name, id, domain, description, industry, employees, annual_revenue/u,
      },
    );
  });

  test("a label names no field, so a relabelled field never takes another's write", async () => {
    const ids = await idsOf("companies");
    // Industry becomes Sector and Domain takes its label: `industry` still names the first.
    await relabelCompanyField("industry", "Sector");
    await relabelCompanyField("domain", "Industry");
    await assert.rejects(createCompany({ Industry: "retail", name: "Relabelled" }), {
      code: "BAD_REQUEST",
      message:
        /^Companies has no field "Industry"\. Its fields: name, id, domain, description, industry,/u,
    });
    const {
      records: [created],
    } = await createCompany({ industry: "retail", name: "Relabelled" });
    assert.ok(created);
    assert.equal(created.values[idOf(ids, "industry")], "retail");
    assert.equal(created.values[idOf(ids, "domain")], null);
    await relabelCompanyField("domain", "Domain");
    await relabelCompanyField("industry", "Industry");
  });

  test("a batch create is all or nothing", async () => {
    const ids = await idsOf("companies");
    const existing = await companyNames();
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { name: "Kept?" } }, { values: { employees: "lots", name: "Bad" } }],
        workspace: fixture.slug,
      }),
      // The refused value's attribute, by id: what a client tells the field by.
      { code: "BAD_REQUEST", data: { attributeId: idOf(ids, "employees") } },
    );
    assert.deepEqual(await companyNames(), existing, "neither record was created");
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: Array.from({ length: MAX_CREATE_RECORDS + 1 }, () => ({ values: {} })),
        workspace: fixture.slug,
      }),
      { code: "BAD_REQUEST" },
    );
    const { records } = await client.records.create({
      object: "companies",
      records: [{ values: { name: "First" } }, { values: { name: "Second" } }],
      workspace: fixture.slug,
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
      config: { columns: [{ attributeId: "name" }, { attributeId: "employees", width: 120 }] },
      name: "Big companies",
      object: "companies",
      workspace: fixture.slug,
    });
    const { view: filtered } = await client.views.update({
      config: {
        filter: { conditions: [{ attributeId: "employees", operator: "gt", value: 100 }] },
      },
      object: "companies",
      view: "Big companies",
      workspace: fixture.slug,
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
      workspace: fixture.slug,
    });
    assert.equal(joined.config.filter.conditions.length, 1, "a join change keeps the conditions");
  });

  test("a view's change is the caller's own until a reset takes it back", async () => {
    const { view } = await client.views.create({
      name: "Own",
      object: "companies",
      workspace: fixture.slug,
    });
    const { view: changed } = await client.views.update({
      config: { rowHeight: "tall" },
      object: "companies",
      view: view.id,
      workspace: fixture.slug,
    });
    assert.equal(changed.config.rowHeight, "tall");
    assert.deepEqual(changed.mine, ["rowHeight"]);
    const { view: reset } = await client.views.update({
      object: "companies",
      reset: ["rowHeight"],
      view: view.id,
      workspace: fixture.slug,
    });
    assert.equal(reset.config.rowHeight, "short");
    assert.deepEqual(reset.mine, []);
  });

  test("an attribute's config update merges: a new prompt keeps the options", async () => {
    await addSalesColumn(fixture.organizationId, "companies", "segment text", {
      options: [
        { color: "blue", label: "SMB", value: "smb" },
        { color: "green", label: "Enterprise", value: "enterprise" },
      ],
      type: "select",
    });
    const { attribute } = await client.attributes.update({
      attribute: "segment",
      config: { ai: { prompt: "Which segment?" } },
      object: "companies",
      workspace: fixture.slug,
    });
    assert.deepEqual(attribute.config.ai, { prompt: "Which segment?" });
    assert.equal(attribute.config.options?.length, 2);
    const { attribute: updated } = await client.attributes.update({
      attribute: "segment",
      config: { ai: { prompt: "Which market segment?" } },
      object: "companies",
      workspace: fixture.slug,
    });
    assert.equal(updated.id, attribute.id);
    assert.deepEqual(updated.config, {
      ...attribute.config,
      ai: { prompt: "Which market segment?" },
    });
  });

  test("reordering names every field", async () => {
    const { attributes } = await client.objects.get({ object: "people", workspace: fixture.slug });
    const changed = { reason: "list-changed" };
    // Not every field (one added since the list was read), or one the object doesn't have
    // (deleted since): the list is out of date.
    await assert.rejects(
      client.attributes.reorder({
        attributes: ["name", "email"],
        object: "people",
        workspace: fixture.slug,
      }),
      {
        code: "BAD_REQUEST",
        data: changed,
        message: /^Name every field of People in its new order:/u,
      },
    );
    const slugs = attributes.map((attribute) => attribute.slug);
    await assert.rejects(
      client.attributes.reorder({
        attributes: [...slugs.slice(1), "gone"],
        object: "people",
        workspace: fixture.slug,
      }),
      { code: "BAD_REQUEST", data: changed, message: /^People has no field "gone"\./u },
    );
    const reversed = slugs.toReversed();
    await client.attributes.reorder({
      attributes: reversed,
      object: "people",
      workspace: fixture.slug,
    });
    const reordered = await client.objects.get({ object: "people", workspace: fixture.slug });
    assert.deepEqual(
      reordered.attributes.map((attribute) => attribute.slug),
      reversed,
    );
  });

  test("reordering objects names every object once; the list follows the order", async () => {
    const { objects } = await client.objects.list({ workspace: fixture.slug });
    const slugs = objects.map((object) => object.slug);
    const changed = { reason: "list-changed" };
    await assert.rejects(
      client.objects.reorder({ objects: slugs.slice(1), workspace: fixture.slug }),
      {
        code: "BAD_REQUEST",
        data: changed,
        message: /^Name every object of the workspace in its new order:/u,
      },
    );
    await assert.rejects(
      client.objects.reorder({ objects: [...slugs, "gone"], workspace: fixture.slug }),
      {
        code: "BAD_REQUEST",
        data: changed,
        message: /^No object "gone" in this workspace\./u,
      },
    );
    const reversed = slugs.toReversed();
    await client.objects.reorder({ objects: reversed, workspace: fixture.slug });
    const reordered = await client.objects.list({ workspace: fixture.slug });
    assert.deepEqual(
      reordered.objects.map((object) => object.slug),
      reversed,
    );
  });

  test("a layout input names an object exactly when it is a record page's", async () => {
    await assert.rejects(client.layouts.get({ surface: "record", workspace: fixture.slug }), {
      code: "BAD_REQUEST",
    });
    await assert.rejects(
      client.layouts.get({ object: "people", surface: "home", workspace: fixture.slug }),
      {
        code: "BAD_REQUEST",
      },
    );
    const { layout } = await client.layouts.get({
      object: "people",
      surface: "record",
      workspace: fixture.slug,
    });
    assert.equal(layout.object?.slug, "people");
  });

  test("an object's label attribute is named by slug", async () => {
    const ids = await idsOf("companies");
    const { object } = await client.objects.update({
      labelAttribute: "domain",
      object: "companies",
      workspace: fixture.slug,
    });
    assert.equal(object.labelAttributeId, idOf(ids, "domain"));
    const { object: back } = await client.objects.update({
      labelAttribute: "name",
      object: "companies",
      workspace: fixture.slug,
    });
    assert.equal(back.labelAttributeId, idOf(ids, "name"));
  });
});
