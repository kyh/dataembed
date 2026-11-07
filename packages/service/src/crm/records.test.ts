import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import type { CellStatus, CellWrite, JsonValue } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordEvent, recordValue } from "@repo/db/drizzle-schema";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createAttribute, deleteAttribute, updateAttribute } from "./attributes";
import { createObject, deleteObject, getObject } from "./objects";
import { createPluginApis } from "./plugin-apis";
import { createView, deleteView, updateView } from "./views";
import {
  commentOnRecord,
  deleteRecords,
  getRecord,
  listRecordEvents,
  listRecords,
  relatedRecords,
  searchRecords,
  setRecordCells,
  updateRecord,
} from "./records";
import { createRecord, readBackOf } from "../testing/records";

/**
 * The record service end to end on a workspace's managed source (real tables in a `ws_…`
 * schema of the test database): validation, filters, sorting, keyset paging, overlay cells and
 * their filter pushdown, references, the timeline and DDL for custom objects.
 */
const attributeId = (schema: ObjectWithSchema, slug: string) => {
  const found = schema.attributes.find((candidate) => candidate.slug === slug);
  assert.ok(found, `attribute ${slug}`);
  return found.id;
};

/** A cell write as the type checker takes it. */
const asCellWrite = (cell: CellWrite) => cell;

/** A plugin context's write warnings, which these tests don't look at. */
const ignoreWarning = () => null;

/** The refusal of plugin code whose starter lacks `scope` (labelled `label`). */
const pluginLacks = (scope: string, label: string) =>
  hasCode(
    "FORBIDDEN",
    `This plugin acts with the scopes of the key or connected app that started it, which doesn't have ${label} (${scope}).`,
  );

describe("record service on the managed source", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;
  let people: ObjectWithSchema;
  let zetaId = "";

  const company = (slug: string) => attributeId(companies, slug);
  const companyValues = (values: Record<string, JsonValue>) =>
    Object.fromEntries(Object.entries(values).map(([slug, value]) => [company(slug), value]));

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    people = await getObject(fixture.workspace, "people");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("creates a record with normalized values and logs it", async () => {
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: companyValues({
        annual_revenue: 1000.5,
        domain: "zeta.example",
        employees: "42",
        industry: "software",
        name: "Zeta Labs",
      }),
    });
    zetaId = record.id;
    const { values } = readBackOf(record);
    assert.equal(values[company("name")], "Zeta Labs");
    assert.equal(values[company("employees")], 42);
    assert.equal(values[company("annual_revenue")], 1000.5);
    assert.match(String(values[company("created_at")]), /^\d{4}-\d{2}-\d{2}T/u);

    const { events } = await listRecordEvents(fixture.workspace, {
      limit: 10,
      object: "companies",
      recordId: zetaId,
    });
    assert.deepEqual(
      events.map((event) => [event.kind, event.actor.type]),
      [["created", "user"]],
    );
    assert.ok(
      events[0]?.changes.some(
        (change) => change.attributeId === company("name") && change.after === "Zeta Labs",
      ),
    );
  });

  test("rejects invalid, read-only and unknown values", async () => {
    const cases: Record<string, JsonValue>[] = [
      { [attributeId(people, "email")]: "not-an-email" },
      { [company("industry")]: "aerospace" },
      { [company("created_at")]: "2024-01-01T00:00:00Z" },
      { "00000000-0000-4000-8000-000000000000": "x" },
    ];
    for (const values of cases) {
      const object = attributeId(people, "email") in values ? "people" : "companies";
      await assert.rejects(
        createRecord(fixture.workspace, { object, values }),
        hasCode("BAD_REQUEST"),
      );
    }
  });

  test("filters, sorts and pages with keyset cursors", async () => {
    for (const [name, employees] of [
      ["Alpha Co", 5],
      ["Beta Co", 15],
      ["Gamma Co", 25],
    ] as const) {
      await createRecord(fixture.workspace, {
        object: "companies",
        values: companyValues({ employees, industry: "retail", name }),
      });
    }
    const filter = {
      conditions: [{ attributeId: company("name"), operator: "endsWith" as const, value: " co" }],
      join: "and" as const,
    };
    const sorts = [{ attributeId: company("employees"), direction: "desc" as const }];
    const first = await listRecords(fixture.workspace, {
      filter,
      limit: 2,
      object: "companies",
      sorts,
    });
    assert.deepEqual(first.total, { count: 3, exact: true });
    assert.ok(first.nextCursor);
    const second = await listRecords(fixture.workspace, {
      cursor: first.nextCursor,
      filter,
      limit: 2,
      object: "companies",
      sorts,
    });
    assert.equal(second.nextCursor, null);
    // Only the first page counts: the pages a cursor continues don't count again.
    assert.equal(second.total, null);
    assert.deepEqual(
      [...first.rows, ...second.rows].map((row) => row.values[company("name")]),
      ["Gamma Co", "Beta Co", "Alpha Co"],
    );

    const big = await listRecords(fixture.workspace, {
      filter: {
        conditions: [
          { attributeId: company("employees"), operator: "gt", value: "20" },
          { attributeId: company("industry"), operator: "inArray", value: ["retail", "software"] },
        ],
        join: "and",
      },
      object: "companies",
    });
    assert.deepEqual(big.rows.map((row) => row.values[company("name")]).toSorted(), [
      "Acme Corp",
      "Gamma Co",
      "Zeta Labs",
    ]);

    await assert.rejects(
      listRecords(fixture.workspace, {
        filter: {
          conditions: [{ attributeId: company("employees"), operator: "iLike", value: "4" }],
          join: "and",
        },
        object: "companies",
      }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("updates with a before/after diff and skips no-op edits", async () => {
    const { record } = await updateRecord(fixture.workspace, {
      object: "companies",
      recordId: zetaId,
      values: companyValues({ employees: 50, name: "Zeta Labs" }),
    });
    assert.equal(readBackOf(record).values[company("employees")], 50);
    await updateRecord(fixture.workspace, {
      object: "companies",
      recordId: zetaId,
      values: companyValues({ employees: 50 }),
    });
    const { events } = await listRecordEvents(fixture.workspace, {
      limit: 10,
      object: "companies",
      recordId: zetaId,
    });
    assert.deepEqual(
      events.map((event) => event.kind),
      ["updated", "created"],
    );
    assert.deepEqual(events[0]?.changes, [
      { after: 50, attributeId: company("employees"), before: 42 },
    ]);
  });

  test("resolves reference labels and related records", async () => {
    const companyRef = attributeId(people, "company");
    const { record: person } = await createRecord(fixture.workspace, {
      object: "people",
      values: { [attributeId(people, "name")]: "Iris Vale", [companyRef]: zetaId },
    });
    const page = await listRecords(fixture.workspace, {
      filter: {
        conditions: [{ attributeId: companyRef, operator: "eq", value: zetaId }],
        join: "and",
      },
      object: "people",
    });
    assert.deepEqual(
      page.rows.map((row) => row.id),
      [person.id],
    );
    assert.equal(page.referenceLabels[companies.object.id]?.[zetaId], "Zeta Labs");

    const { related } = await relatedRecords(fixture.workspace, {
      object: "companies",
      recordId: zetaId,
    });
    const peopleAtZeta = related.find((group) => group.object.slug === "people");
    assert.equal(peopleAtZeta?.total, 1);
    assert.equal(peopleAtZeta?.rows[0]?.id, person.id);
    // The group carries its object's attributes, as objects.get has them.
    const { attributes: peopleAttributes } = await getObject(fixture.workspace, "people");
    assert.deepEqual(peopleAtZeta?.attributes, peopleAttributes);
  });

  test("stores overlay cells, filters on them and logs enrichment", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "Describe the company in three words." } },
      label: "Summary",
      object: companies.object.id,
      type: "ai-enrich/ai",
    });
    assert.equal(attribute.storage, "overlay");
    assert.equal(attribute.columnName, null);
    const all = await listRecords(fixture.workspace, { object: "companies" });
    const others = all.rows.map((row) => row.id).filter((id) => id !== zetaId);
    const [running = "", ...rest] = others;

    await setRecordCells(fixture.workspace, {
      cells: [
        {
          attributeId: attribute.id,
          provenance: { model: "test/model", sources: [{ url: "https://zeta.example" }] },
          recordId: zetaId,
          status: "done",
          value: "Developer tools company",
        },
        { attributeId: attribute.id, recordId: running, status: "running" },
      ],
      object: "companies",
    });

    const contains = await listRecords(fixture.workspace, {
      filter: {
        conditions: [{ attributeId: attribute.id, operator: "iLike", value: "developer" }],
        join: "and",
      },
      object: "companies",
    });
    assert.deepEqual(
      contains.rows.map((row) => row.id),
      [zetaId],
    );
    assert.equal(contains.rows[0]?.values[attribute.id], "Developer tools company");
    assert.equal(contains.rows[0]?.cells[attribute.id]?.status, "done");
    assert.equal(contains.rows[0]?.cells[attribute.id]?.provenance?.model, "test/model");

    const others2 = await listRecords(fixture.workspace, {
      filter: {
        conditions: [
          { attributeId: attribute.id, operator: "ne", value: "Developer tools company" },
        ],
        join: "and",
      },
      object: "companies",
    });
    assert.deepEqual(others2.rows.map((row) => row.id).toSorted(), others.toSorted());

    const empty = await listRecords(fixture.workspace, {
      filter: {
        conditions: [{ attributeId: attribute.id, operator: "isEmpty", value: "" }],
        join: "and",
      },
      object: "companies",
    });
    assert.deepEqual(empty.rows.map((row) => row.id).toSorted(), [running, ...rest].toSorted());

    await assert.rejects(
      listRecords(fixture.workspace, {
        object: "companies",
        sorts: [{ attributeId: attribute.id, direction: "asc" }],
      }),
      hasCode("BAD_REQUEST"),
    );

    const { events } = await listRecordEvents(fixture.workspace, {
      limit: 1,
      object: "companies",
      recordId: zetaId,
    });
    assert.equal(events[0]?.kind, "enriched");
    const runningEvents = await listRecordEvents(fixture.workspace, {
      limit: 5,
      object: "companies",
      recordId: running,
    });
    assert.equal(
      runningEvents.events.some((event) => event.kind === "enriched"),
      false,
    );
  });

  test("onlyIfStatus releases only the cells still queued or running", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "A tagline." } },
      label: "Tagline",
      object: companies.object.id,
      type: "ai-enrich/ai",
    });
    const page = await listRecords(fixture.workspace, { object: "companies" });
    const [queued = "", done = "", running = "", absent = ""] = page.rows.map((row) => row.id);
    assert.ok(absent, "four companies");
    await setRecordCells(fixture.workspace, {
      cells: [
        { attributeId: attribute.id, recordId: queued, status: "queued" },
        { attributeId: attribute.id, recordId: done, status: "done", value: "Kept" },
        {
          attributeId: attribute.id,
          provenance: { model: "test/model" },
          recordId: running,
          status: "running",
          value: "Draft",
        },
      ],
      object: "companies",
    });
    // Provenance describes a value: a status-only cell write can't carry it, in types…
    const statusOnly = { attributeId: attribute.id, recordId: queued, status: "queued" } as const;
    assert.equal(asCellWrite(statusOnly).status, "queued");
    // @ts-expect-error -- a status-only write has no value, so it can't name a provenance
    assert.ok(asCellWrite({ ...statusOnly, provenance: null }));
    // …and at runtime, for a JSON caller.
    const statusWithProvenance = JSON.stringify({
      attributeId: attribute.id,
      provenance: null,
      recordId: queued,
      status: "running",
    });
    await assert.rejects(
      setRecordCells(fixture.workspace, {
        cells: [JSON.parse(statusWithProvenance)],
        object: "companies",
      }),
      hasCode("BAD_REQUEST", /can't name a provenance/u),
    );
    const eventCount = async () => {
      const rows = await db
        .select({ id: recordEvent.id })
        .from(recordEvent)
        .where(eq(recordEvent.objectId, companies.object.id));
      return rows.length;
    };
    const events = await eventCount();

    const release = (value?: JsonValue) =>
      setRecordCells(fixture.workspace, {
        cells: [queued, done, running, absent].map((recordId): CellWrite =>
          value === undefined
            ? {
                attributeId: attribute.id,
                error: "The run was cancelled.",
                recordId,
                status: "failed",
              }
            : {
                attributeId: attribute.id,
                error: "The run was cancelled.",
                recordId,
                status: "failed",
                value,
              },
        ),
        object: "companies",
        onlyIfStatus: ["queued", "running"],
      });
    await assert.rejects(release("not allowed"), hasCode("BAD_REQUEST"));
    await release();

    const stored = await db
      .select()
      .from(recordValue)
      .where(eq(recordValue.attributeId, attribute.id));
    const byRecord = new Map(stored.map((row) => [row.recordId, row]));
    assert.deepEqual(
      [queued, done, running].map((id) => [byRecord.get(id)?.status, byRecord.get(id)?.error]),
      [
        ["failed", "The run was cancelled."],
        ["done", null],
        ["failed", "The run was cancelled."],
      ],
    );
    assert.equal(byRecord.get(done)?.value, "Kept", "a finished cell keeps its result");
    assert.equal(byRecord.get(running)?.provenance?.model, "test/model", "provenance kept");
    assert.equal(byRecord.has(absent), false, "an idle cell isn't created");
    assert.equal(await eventCount(), events, "status-only: no events");
  });

  test("cell writes answer how many cells they wrote", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "A motto." } },
      label: "Motto",
      object: companies.object.id,
      type: "ai-enrich/ai",
    });
    const page = await listRecords(fixture.workspace, { object: "companies" });
    const [first = "", second = ""] = page.rows.map((row) => row.id);
    assert.ok(second, "two companies");
    const cell = (recordId: string, status: CellStatus): CellWrite => ({
      attributeId: attribute.id,
      recordId,
      status,
    });
    const written = (cells: CellWrite[], onlyIfStatus?: CellStatus[]) =>
      setRecordCells(fixture.workspace, { cells, object: "companies", onlyIfStatus });

    assert.deepEqual(await written([]), { written: 0 });
    assert.deepEqual(await written([cell(first, "running"), cell(second, "queued")]), {
      written: 2,
    });
    assert.deepEqual(await written([cell(first, "queued"), cell(first, "running")]), {
      written: 1,
    });
    const gone = "00000000-0000-4000-8000-000000000000";
    assert.deepEqual(await written([cell(gone, "running")]), { written: 0 });
    assert.deepEqual(await written([cell(first, "running"), cell(gone, "running")]), {
      written: 1,
    });

    await written([cell(second, "done")]);
    assert.deepEqual(
      await written(
        [first, second, gone].map((recordId) => cell(recordId, "idle")),
        ["queued", "running"],
      ),
      { written: 1 },
    );
  });

  test("views keep sanitized configs, naming attributes by id, and drive list", async () => {
    const current = await getObject(fixture.workspace, "companies");
    const summary = attributeId(current, "summary");
    const config = (columns: string[]) => ({
      columns: columns.map((column) => ({ attributeId: column, hidden: false })),
      filter: {
        conditions: [{ attributeId: "Industry", operator: "eq" as const, value: "retail" }],
        join: "and" as const,
      },
      rowHeight: "short" as const,
      sorts: [
        { attributeId: summary, direction: "asc" as const },
        { attributeId: "name", direction: "desc" as const },
      ],
    });
    await assert.rejects(
      createView(fixture.workspace, {
        config: config(["name", "00000000-0000-4000-8000-000000000000"]),
        name: "Retail",
        object: "companies",
        personal: false,
        type: "table",
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.startsWith(
          'Companies has no attribute "00000000-0000-4000-8000-000000000000". Its attributes: name,',
        ),
    );
    await assert.rejects(
      createView(fixture.workspace, {
        config: config(["name", company("name")]),
        name: "Retail",
        object: "companies",
        personal: false,
        type: "table",
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message === "Each attribute can appear in a view once.",
    );
    // Slugs and labels are stored as ids; a sort on an unsortable (AI) attribute is dropped.
    const { view } = await createView(fixture.workspace, {
      config: config(["name"]),
      name: "Retail",
      object: "companies",
      personal: false,
      type: "table",
    });
    assert.deepEqual(
      view.config.columns.map((column) => column.attributeId),
      [company("name")],
    );
    assert.deepEqual(
      view.config.filter.conditions.map((condition) => condition.attributeId),
      [company("industry")],
    );
    assert.deepEqual(view.config.sorts, [{ attributeId: company("name"), direction: "desc" }]);

    const page = await listRecords(fixture.workspace, { object: "companies", viewId: view.id });
    assert.deepEqual(
      page.rows.map((row) => row.values[company("name")]),
      ["Gamma Co", "Beta Co", "Alpha Co"],
    );
    const overridden = await listRecords(fixture.workspace, {
      filter: { conditions: [], join: "and" },
      object: "companies",
      viewId: view.id,
    });
    assert.ok(overridden.rows.length > page.rows.length);

    // A view is named on its object by id, or by its name when only one view has it.
    const { view: renamed } = await updateView(fixture.workspace, {
      name: "Shops",
      object: "companies",
      view: view.id,
    });
    assert.equal(renamed.name, "Shops");
    await createView(fixture.workspace, {
      name: "shops",
      object: "companies",
      personal: false,
      type: "table",
    });
    await assert.rejects(
      deleteView(fixture.workspace, { object: "companies", view: "SHOPS" }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      deleteView(fixture.workspace, { object: "companies", view: "Stores" }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      deleteView(fixture.workspace, { object: "people", view: view.id }),
      hasCode("NOT_FOUND"),
    );
    assert.deepEqual(await deleteView(fixture.workspace, { object: "companies", view: view.id }), {
      deleted: true,
    });
    assert.deepEqual(await deleteView(fixture.workspace, { object: "companies", view: "Shops" }), {
      deleted: true,
    });
    const { views } = await getObject(fixture.workspace, "companies");
    const [defaultView] = views;
    assert.ok(defaultView);
    await assert.rejects(
      deleteView(fixture.workspace, { object: "companies", view: defaultView.name }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("searches by label and records comments", async () => {
    const { results } = await searchRecords(fixture.workspace, {
      limit: 5,
      object: "companies",
      query: "zet",
    });
    assert.deepEqual(results, [{ id: zetaId, label: "Zeta Labs" }]);

    const { event } = await commentOnRecord(fixture.workspace, {
      message: "Met them at the conference.",
      object: "companies",
      recordId: zetaId,
    });
    assert.equal(event.kind, "comment");
    assert.equal(event.message, "Met them at the conference.");
  });

  test("deletes records with their overlay values", async () => {
    const { deleted } = await deleteRecords(fixture.workspace, {
      object: "companies",
      recordIds: [zetaId, "00000000-0000-4000-8000-000000000000"],
    });
    assert.equal(deleted, 1);
    await assert.rejects(
      getRecord(fixture.workspace, { object: "companies", recordId: zetaId }),
      hasCode("NOT_FOUND"),
    );
    const leftovers = await db.query.recordValue.findMany({ where: { recordId: zetaId } });
    assert.deepEqual(leftovers, []);
    const { events } = await listRecordEvents(fixture.workspace, {
      limit: 1,
      object: "companies",
      recordId: zetaId,
    });
    assert.equal(events[0]?.kind, "deleted");
  });

  test("custom objects and attributes run DDL", async () => {
    const projects = await createObject(fixture.workspace, {
      icon: "folder",
      labelPlural: "Projects",
      labelSingular: "Project",
    });
    assert.equal(projects.object.slug, "projects");
    assert.deepEqual(projects.attributes.map((row) => row.slug).toSorted(), [
      "created_at",
      "id",
      "name",
      "updated_at",
    ]);
    const { attribute: budget } = await createAttribute(fixture.workspace, {
      config: { currency: "eur" },
      label: "Budget",
      object: projects.object.id,
      type: "currency",
    });
    assert.deepEqual(
      [budget.storage, budget.columnName, budget.config],
      ["column", "budget", { currency: "EUR" }],
    );
    const { record } = await createRecord(fixture.workspace, {
      object: "projects",
      values: { [attributeId(projects, "name")]: "Rollout", [budget.id]: 1200 },
    });
    assert.equal(readBackOf(record).values[budget.id], 1200);

    const columnsOf = async () => {
      const rows = await getManagedPool().unsafe(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'projects' ORDER BY column_name",
        [projects.object.sourceSchema],
      );
      return rows.map((row) => String(row.column_name));
    };
    assert.deepEqual(await columnsOf(), ["budget", "created_at", "id", "name", "updated_at"]);
    await deleteAttribute(fixture.workspace, { attribute: budget.id, object: "projects" });
    assert.deepEqual(await columnsOf(), ["created_at", "id", "name", "updated_at"]);
    await deleteObject(fixture.workspace, projects.object.id);
    assert.deepEqual(await columnsOf(), []);
  });

  test("plugin code is held to the access of the procedure each call matches, with its scopes", async () => {
    const reader = createWorkspaceContext({
      actor: { id: "enrich", name: "Enrich", type: "plugin" },
      organizationId: fixture.organizationId,
      scopes: ["records:read"],
    });
    const { objects, records } = createPluginApis(reader, ignoreWarning);
    const page = await records.list({ limit: 1, object: "companies" });
    const [first] = page.rows;
    assert.ok(first);
    const read = await records.get({ object: "companies", recordId: first.id });
    assert.equal(read?.id, first.id);
    const writes = [
      () => records.create({ object: "companies", values: {} }),
      () => records.update({ object: "companies", recordId: first.id, values: {} }),
      () => records.setCells({ cells: [], object: "companies" }),
    ];
    for (const write of writes) {
      await assert.rejects(write, pluginLacks("records:write", "Change records"));
    }
    await assert.rejects(objects.list(), pluginLacks("schema:read", "Read schema"));
    await assert.rejects(objects.get("companies"), pluginLacks("schema:read", "Read schema"));
    await assert.rejects(
      objects.createAttribute({ config: {}, label: "Score", object: "companies", type: "number" }),
      pluginLacks("schema:write", "Change schema"),
    );
    const schemaReader = createPluginApis({ ...reader, scopes: ["schema:read"] }, ignoreWarning);
    const schema = await schemaReader.objects.get("companies");
    assert.equal(schema?.object.slug, "companies");
  });

  test("related records include an object's references to itself", async () => {
    const teams = await createObject(fixture.workspace, {
      icon: "folder",
      labelPlural: "Teams",
      labelSingular: "Team",
    });
    const { attribute: parent } = await createAttribute(fixture.workspace, {
      config: { reference: { targetObject: teams.object.id } },
      label: "Parent",
      object: teams.object.id,
      type: "record_reference",
    });
    const name = attributeId(teams, "name");
    const { record: platform } = await createRecord(fixture.workspace, {
      object: "teams",
      values: { [name]: "Platform" },
    });
    const { record: storage } = await createRecord(fixture.workspace, {
      object: "teams",
      values: { [name]: "Storage", [parent.id]: platform.id },
    });
    const { related } = await relatedRecords(fixture.workspace, {
      object: "teams",
      recordId: platform.id,
    });
    assert.deepEqual(
      related.map((group) => [
        group.object.slug,
        group.attribute.slug,
        group.rows.map((row) => row.id),
        group.total,
      ]),
      [["teams", "parent", [storage.id], 1]],
    );
  });

  // A workspace of its own: its deals are the samples, as a new workspace has them.
  describe("one column of a board (group)", () => {
    let samples: TestWorkspace;
    let deals: ObjectWithSchema;

    const deal = (slug: string) => attributeId(deals, slug);
    const column = async (value: string | null, filter?: FilterGroup) => {
      const page = await listRecords(samples.workspace, {
        filter,
        group: { attributeId: "stage", value },
        object: "deals",
      });
      return {
        names: page.rows.map((row) => row.values[deal("name")]).toSorted(),
        total: page.total?.count,
      };
    };

    before(async () => {
      samples = await createTestWorkspace();
      await bootstrapTestWorkspace(samples.organizationId);
      deals = await getObject(samples.workspace, "deals");
    });

    after(async () => {
      await samples.remove();
    });

    test("an option's column holds its records, each column with its own total", async () => {
      assert.deepEqual(await column("won"), { names: ["Initech expansion (sample)"], total: 1 });
      assert.deepEqual(await column("proposal"), {
        names: ["Acme annual plan (sample)"],
        total: 1,
      });
      assert.deepEqual(await column("lead"), { names: [], total: 0 });
    });

    test("the column of no option holds empty values and options since removed", async () => {
      await createRecord(samples.workspace, {
        object: "deals",
        values: { [deal("name")]: "Loose" },
      });
      await createRecord(samples.workspace, {
        object: "deals",
        values: { [deal("name")]: "Gone", [deal("stage")]: "lost" },
      });
      const stage = deals.attributes.find((attribute) => attribute.slug === "stage");
      await updateAttribute(samples.workspace, {
        attribute: "stage",
        config: { options: stage?.config.options?.filter((option) => option.value !== "lost") },
        object: "deals",
      });
      assert.deepEqual(await column(null), { names: ["Gone", "Loose"], total: 2 });
    });

    test("it narrows the view's filter, an `or` one included", async () => {
      const either: FilterGroup = {
        conditions: [
          { attributeId: "name", operator: "iLike", value: "Acme" },
          { attributeId: "name", operator: "iLike", value: "Initech" },
        ],
        join: "or",
      };
      assert.deepEqual(await column("won", either), {
        names: ["Initech expansion (sample)"],
        total: 1,
      });
      assert.deepEqual(await column("qualified", either), { names: [], total: 0 });
    });

    test("only a select field groups, by one of its options", async () => {
      await assert.rejects(
        listRecords(samples.workspace, {
          group: { attributeId: "name", value: "x" },
          object: "deals",
        }),
        hasCode("BAD_REQUEST", "group takes a select field; Name isn't one."),
      );
      await assert.rejects(
        listRecords(samples.workspace, {
          group: { attributeId: "stage", value: "nope" },
          object: "deals",
        }),
        hasCode("BAD_REQUEST", /^Stage has no option "nope"/u),
      );
    });
  });
});
