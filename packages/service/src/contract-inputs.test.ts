/* oxlint-disable landmines-structure/colocated-tests -- a router test: it reaches the router through testing/router-client, which this rule takes for its subject */
import "./testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { DataRecord } from "@repo/contract/record/record-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import { valueText } from "@repo/contract/value/value-text";

import { dbSuiteSkip } from "./testing/db-suite.ts";
import { routerClientFor } from "./testing/router-client.ts";
import type { TestWorkspace } from "./testing/workspace.fixture.ts";
import {
  addSalesColumn,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  testKeyPrincipal,
} from "./testing/workspace.fixture.ts";

const idOf = (ids: Map<string, string>, slug: string) => {
  const id = ids.get(slug);
  assert.ok(id !== undefined && id !== "", slug);

  return id;
};

const nameOf = (row: DataRecord, ids: Map<string, string>) =>
  valueText(row.values[idOf(ids, "name")]);

describe("model-friendly inputs through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let client: ReturnType<typeof routerClientFor>;

  const idsOf = async (object: string) => {
    const { fields } = await client.objects.get({ object, workspace: fixture.slug });

    return new Map(fields.map((field) => [field.slug, field.id]));
  };

  const companyNames = async () => {
    const ids = await idsOf("companies");

    const { records } = await client.records.list({
      fields: ["name"],
      limit: 200,
      object: "companies",
      workspace: fixture.slug,
    });

    return records.map((record) => nameOf(record, ids)).toSorted();
  };

  const relabelCompanyField = async (field: string, label: string) =>
    await client.fields.update({ field, label, object: "companies", workspace: fixture.slug });

  const createCompany = async (values: Record<string, string>) =>
    await client.records.create({
      object: "companies",
      records: [{ values }],
      workspace: fixture.slug,
    });

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesDemo(fixture.workspaceId);
    client = routerClientFor(testKeyPrincipal(fixture, "admin"));
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("records name fields by id or slug; values come back by id, with the label", async () => {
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
      fields: ["employees"],
      filter: { conditions: [{ field: "employees", operator: "gte", value: 300 }] },
      object: "companies",
      sorts: [{ field: "name", direction: "asc" }],
      workspace: fixture.slug,
    });

    assert.ok(page.records.length >= 2);
    assert.ok(page.records.some((row) => row.id === created.id));
    const names = page.records.map((row) => nameOf(row, ids));
    assert.deepEqual(names, names.toSorted());

    for (const row of page.records) {
      assert.deepEqual(
        Object.keys(row.values).toSorted(),
        [idOf(ids, "employees"), idOf(ids, "name")].toSorted(),
        "the requested field and the label field",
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

  test("a field named twice, or by a name it doesn't have, is refused with the slugs", async () => {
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
        fields: ["revenue"],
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
      { code: "BAD_REQUEST", data: { fieldId: idOf(ids, "employees") } },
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
      config: { columns: [{ field: "name" }, { field: "employees", width: 120 }] },
      name: "Big companies",
      object: "companies",
      workspace: fixture.slug,
    });

    const { view: filtered } = await client.views.update({
      config: {
        filter: { conditions: [{ field: "employees", operator: "gt", value: 100 }] },
      },
      object: "companies",
      view: "Big companies",
      workspace: fixture.slug,
    });

    assert.deepEqual(filtered.config.columns, [
      { field: idOf(ids, "name"), hidden: false },
      { field: idOf(ids, "employees"), hidden: false, width: 120 },
    ]);
    assert.deepEqual(filtered.config.filter, {
      conditions: [{ field: idOf(ids, "employees"), operator: "gt", value: "100" }],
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

  test("a field's config update merges: a new prompt keeps the options", async () => {
    await addSalesColumn(fixture.workspaceId, "companies", "segment text", {
      config: {
        options: [
          { color: "blue", label: "SMB", value: "smb" },
          { color: "green", label: "Enterprise", value: "enterprise" },
        ],
      },
      type: "select",
    });

    const { field } = await client.fields.update({
      field: "segment",
      config: { ai: { prompt: "Which segment?" } },
      object: "companies",
      workspace: fixture.slug,
    });

    assert.deepEqual(field.config.ai, { prompt: "Which segment?" });
    assert.equal(field.config.options?.length, 2);

    const { field: updated } = await client.fields.update({
      field: "segment",
      config: { ai: { prompt: "Which market segment?" } },
      object: "companies",
      workspace: fixture.slug,
    });

    assert.equal(updated.id, field.id);
    assert.deepEqual(updated.config, {
      ...field.config,
      ai: { prompt: "Which market segment?" },
    });
  });

  test("reordering names every field", async () => {
    const { fields } = await client.objects.get({ object: "people", workspace: fixture.slug });
    const changed = { reason: "list-changed" };
    await assert.rejects(
      client.fields.reorder({
        fields: ["name", "email"],
        object: "people",
        workspace: fixture.slug,
      }),
      {
        code: "BAD_REQUEST",
        data: changed,
        message: /^Name every field of People in its new order:/u,
      },
    );
    const slugs = fields.map((field) => field.slug);
    await assert.rejects(
      client.fields.reorder({
        fields: [...slugs.slice(1), "gone"],
        object: "people",
        workspace: fixture.slug,
      }),
      { code: "BAD_REQUEST", data: changed, message: /^People has no field "gone"\./u },
    );
    const reversed = slugs.toReversed();
    await client.fields.reorder({
      fields: reversed,
      object: "people",
      workspace: fixture.slug,
    });
    const reordered = await client.objects.get({ object: "people", workspace: fixture.slug });
    assert.deepEqual(
      reordered.fields.map((field) => field.slug),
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

  test("an object's label field is named by slug", async () => {
    const ids = await idsOf("companies");

    const { object } = await client.objects.update({
      labelField: "domain",
      object: "companies",
      workspace: fixture.slug,
    });

    assert.equal(object.labelFieldId, idOf(ids, "domain"));

    const { object: back } = await client.objects.update({
      labelField: "name",
      object: "companies",
      workspace: fixture.slug,
    });

    assert.equal(back.labelFieldId, idOf(ids, "name"));
  });
});
