// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { SCOPE_IDS } from "@repo/contract/access";
import { LIST_CHANGED_REASON } from "@repo/contract/error-data";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import { ORPCError } from "@orpc/server";

import { dbSuiteSkip } from "../testing/db-suite";
import { readBackOf } from "../testing/records";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";

/**
 * The model-friendly inputs, through the router (so the contract parses them first): attributes
 * named by id, slug or label and stored by id; filter values coerced; the label attribute always
 * returned; config updates merged into what is stored; whole-list reorders; references by target
 * object; all-or-nothing batch creates.
 */
const idOf = (ids: Map<string, string>, slug: string) => {
  const id = ids.get(slug);
  assert.ok(id, slug);
  return id;
};

/** A row's value of the companies' name attribute. */
const nameOf = (row: RecordRow, ids: Map<string, string>) => String(row.values[idOf(ids, "name")]);

/** A reorder refused for naming an attribute twice: a plain BAD_REQUEST, no `data`. */
const namedTwice = (error: Error) =>
  error instanceof ORPCError &&
  error.code === "BAD_REQUEST" &&
  error.data === undefined &&
  /given more than once/u.test(error.message);

describe("model-friendly inputs through the router", { skip: dbSuiteSkip }, () => {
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
    await bootstrapTestWorkspace(fixture.organizationId);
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
      { code: "BAD_REQUEST", message: "Name is given more than once." },
    );
    await assert.rejects(client.records.list({ attributeIds: ["revenue"], object: "companies" }), {
      code: "BAD_REQUEST",
      message:
        /^Companies has no attribute "revenue"\. Its attributes: name, domain, description, industry, employees, annual_revenue/u,
    });
  });

  test("a batch create is all or nothing", async () => {
    const ids = await idsOf("companies");
    const existing = await companyNames();
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: { name: "Kept?" } }, { values: { employees: "lots", name: "Bad" } }],
      }),
      // The refused value's attribute, by id: what a client tells the field by.
      { code: "BAD_REQUEST", data: { attributeId: idOf(ids, "employees") } },
    );
    assert.deepEqual(await companyNames(), existing, "neither record was created");
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: Array.from({ length: MAX_CREATE_RECORDS + 1 }, () => ({ values: {} })),
      }),
      { code: "BAD_REQUEST" },
    );
    const { records } = await client.records.create({
      object: "companies",
      records: [{ values: { name: "First" } }, { values: { name: "Second" } }],
    });
    assert.deepEqual(
      records.map((record) => nameOf(readBackOf(record), ids)),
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

  test("a numbered save arriving after a later one of its draft stores nothing", async () => {
    const { view } = await client.views.create({ name: "Numbered", object: "companies" });
    const saved = (rowHeight: "medium" | "tall", draft: string, turn: number) =>
      client.views.update({
        config: { rowHeight },
        object: "companies",
        saveTurn: { draft, turn },
        view: view.id,
      });

    await saved("tall", "one", 2);
    const { view: older } = await saved("medium", "one", 1);
    assert.equal(older.config.rowHeight, "tall", "it answers the view as it stands");
    assert.deepEqual(older.saveTurn, { draft: "one", turn: 2 });

    const { view: later } = await saved("medium", "one", 3);
    assert.equal(later.config.rowHeight, "medium");

    const { view: other } = await saved("tall", "two", 1);
    assert.equal(other.config.rowHeight, "tall", "only a draft's own turns have an order");
  });

  test("a write that isn't numbered neither waits for a turn nor takes one", async () => {
    const { view } = await client.views.create({ name: "Unnumbered", object: "companies" });
    const turn = { draft: "one", turn: 2 };
    await client.views.update({
      config: { rowHeight: "tall" },
      object: "companies",
      saveTurn: turn,
      view: view.id,
    });

    const { view: renamed } = await client.views.update({
      config: { rowHeight: "medium" },
      name: "Renamed",
      object: "companies",
      view: view.id,
    });
    assert.equal(renamed.config.rowHeight, "medium");
    assert.deepEqual(renamed.saveTurn, turn);

    const { view: late } = await client.views.update({
      config: { rowHeight: "short" },
      object: "companies",
      saveTurn: { draft: "one", turn: 1 },
      view: view.id,
    });
    assert.equal(late.config.rowHeight, "medium", "the draft's turn still stands");
  });

  test("saves of one draft at the same moment end on the later turn", async () => {
    const { view } = await client.views.create({ name: "At once", object: "companies" });
    const saved = (rowHeight: "medium" | "tall", turn: number) =>
      client.views.update({
        config: { rowHeight },
        object: "companies",
        saveTurn: { draft: "one", turn },
        view: view.id,
      });
    await Promise.all([saved("tall", 2), saved("medium", 1)]);
    const { views } = await client.objects.get({ object: "companies" });
    assert.equal(views.find(({ id }) => id === view.id)?.config.rowHeight, "tall");
  });

  test("an attribute's config update merges: a new prompt keeps the options", async () => {
    const { attribute } = await client.attributes.create({
      config: {
        ai: { prompt: "Which segment?" },
        options: [
          { color: "blue", label: "SMB", value: "smb" },
          { color: "green", label: "Enterprise", value: "enterprise" },
        ],
      },
      label: "Segment",
      object: "companies",
      type: "select",
    });
    assert.deepEqual(attribute.config.ai, { prompt: "Which segment?" });
    const { attribute: updated } = await client.attributes.update({
      attribute: "segment",
      config: { ai: { prompt: "Which market segment?" } },
      object: "companies",
    });
    assert.equal(updated.id, attribute.id);
    assert.deepEqual(updated.config, {
      ...attribute.config,
      ai: { prompt: "Which market segment?" },
    });
  });

  test("reordering names every attribute; a reference names its target object", async () => {
    const { attributes } = await client.objects.get({ object: "people" });
    const changed = { reason: LIST_CHANGED_REASON };
    // Not every attribute (one added since the list was read), or one the object doesn't have
    // (deleted since): the list is out of date.
    await assert.rejects(
      client.attributes.reorder({ attributes: ["name", "email"], object: "people" }),
      {
        code: "BAD_REQUEST",
        data: changed,
        message: /^Name every attribute of People in its new order:/u,
      },
    );
    const slugs = attributes.map((attribute) => attribute.slug);
    await assert.rejects(
      client.attributes.reorder({ attributes: [...slugs.slice(1), "gone"], object: "people" }),
      { code: "BAD_REQUEST", data: changed, message: /^People has no attribute "gone"\./u },
    );
    // One named twice is a mistake of the list's own, not a change, whatever the list's length.
    await assert.rejects(
      client.attributes.reorder({
        attributes: [...slugs.slice(1), ...slugs.slice(1, 2)],
        object: "people",
      }),
      namedTwice,
    );
    await assert.rejects(
      client.attributes.reorder({ attributes: ["name", "name"], object: "people" }),
      namedTwice,
    );
    const reversed = slugs.toReversed();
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

  test("reordering objects names every object once; the list follows the order", async () => {
    const { objects } = await client.objects.list({});
    const slugs = objects.map((object) => object.slug);
    const changed = { reason: LIST_CHANGED_REASON };
    await assert.rejects(client.objects.reorder({ objects: slugs.slice(1) }), {
      code: "BAD_REQUEST",
      data: changed,
      message: /^Name every object of the workspace in its new order:/u,
    });
    await assert.rejects(client.objects.reorder({ objects: [...slugs, "gone"] }), {
      code: "BAD_REQUEST",
      data: changed,
      message: /^No object "gone" in this workspace\./u,
    });
    await assert.rejects(
      client.objects.reorder({ objects: [...slugs.slice(1), slugs[1] ?? ""] }),
      (error: Error) =>
        error instanceof ORPCError &&
        error.code === "BAD_REQUEST" &&
        error.data === undefined &&
        /given more than once/u.test(error.message),
    );
    const reversed = slugs.toReversed();
    await client.objects.reorder({ objects: reversed });
    const reordered = await client.objects.list({});
    assert.deepEqual(
      reordered.objects.map((object) => object.slug),
      reversed,
    );
  });

  test("a layout input names an object exactly when it is a record page's", async () => {
    await assert.rejects(client.layouts.get({ surface: "record" }), { code: "BAD_REQUEST" });
    await assert.rejects(client.layouts.get({ object: "people", surface: "home" }), {
      code: "BAD_REQUEST",
    });
    const { layout } = await client.layouts.get({ object: "people", surface: "record" });
    assert.equal(layout.object?.slug, "people");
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
