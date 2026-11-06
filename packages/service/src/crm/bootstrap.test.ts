import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, mock, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { getAiSettings } from "../ai/ai-settings";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/postgres/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { isEnabled, loadInstallation } from "../plugins/installation-store";
import { createPluginRegistry, getPluginRegistry } from "../plugins/registry";
import { withTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { bootstrapWorkspace, seedWorkspace } from "./bootstrap";
import { getObject, listObjects } from "./objects";
import { listRecords } from "./records";
import { createWorkspace } from "./team";

/**
 * Sample dates are days from today, and seeding and these assertions each read today: the clock
 * holds still so midnight UTC can't fall between them.
 */
const PINNED_NOW = Date.parse("2026-03-31T23:59:59.000Z");

/** Whether the managed schema of workspace `organizationId` exists. */
const schemaExists = async (organizationId: string) => {
  const [row] = await db.execute<{ found: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = ${managedSchemaName(organizationId)}) AS "found"`,
  );
  return row?.found === true;
};

/** A record's values by attribute slug (records key them by attribute id). */
const valuesBySlug = (attributes: readonly Attribute[], row: RecordRow | undefined) =>
  Object.fromEntries(attributes.map((attribute) => [attribute.slug, row?.values[attribute.id]]));

/**
 * A workspace is set up when it is created (`createWorkspace`), against a real Postgres: its
 * managed source, People, Companies and Deals with their views, and a few sample rows, all there
 * before anyone opens it; and a creation that fails partway leaves nothing behind.
 */
describe("workspace bootstrap", { skip: dbSuiteSkip }, () => {
  const userId = randomUUID();
  const organizations: string[] = [];
  let workspace: WorkspaceContext;

  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: PINNED_NOW });
    await db.insert(user).values({ email: `${userId}@example.com`, id: userId, name: "Bea" });
    const created = await createWorkspace({ id: userId, name: "Bea" }, "Bootstrap");
    organizations.push(created.id);
    workspace = createWorkspaceContext({
      actor: { id: userId, name: "Bea", type: "user" },
      organizationId: created.id,
      role: "owner",
      userId,
    });
  });

  after(async () => {
    for (const organizationId of organizations) {
      // The managed pool ignores server notices ("drop cascades to …").
      await getManagedPool().unsafe(
        `DROP SCHEMA IF EXISTS ${quoteIdent(managedSchemaName(organizationId))} CASCADE`,
      );
      await db.delete(organization).where(eq(organization.id, organizationId));
    }
    await db.delete(user).where(eq(user.id, userId));
    await closeTestPools();
    mock.timers.reset();
  });

  test("a new workspace has its managed source, and crm-starter's Companies, People and Deals", async () => {
    const sources = await db.query.dataSource.findMany({
      where: { organizationId: workspace.organizationId },
    });
    assert.deepEqual(
      sources.map((source) => source.kind),
      ["managed"],
    );
    const { objects } = await listObjects(workspace);
    assert.deepEqual(
      objects.map((object) => object.slug),
      ["companies", "people", "deals"],
    );
    for (const object of objects) {
      assert.equal(object.origin, "managed");
      assert.deepEqual(object.primaryKey, ["id"]);
      assert.ok(object.canInsert && object.canUpdate && object.canDelete);
      assert.ok(object.labelAttributeId, `${object.slug} has a label attribute`);
      const { attributes } = await getObject(workspace, object.id);
      assert.equal(
        object.visibleFieldCount,
        attributes.filter((attribute) => !attribute.isHidden).length,
        `${object.slug} counts the fields it shows`,
      );
    }
  });

  test("each object gets its All table; Deals also gets the Pipeline board, by stage", async () => {
    for (const [slug, name] of [
      ["companies", "All companies"],
      ["people", "All people"],
    ] as const) {
      const { views } = await getObject(workspace, slug);
      assert.deepEqual(
        views.map((view) => [view.name, view.type, view.personal]),
        [[name, "table", false]],
      );
    }
    const { attributes, views } = await getObject(workspace, "deals");
    const stage = attributes.find((attribute) => attribute.slug === "stage");
    assert.ok(stage);
    assert.deepEqual(
      views.map((view) => [view.name, view.type, view.personal, view.typeState]),
      [
        ["All deals", "table", false, "available"],
        ["Pipeline", "kanban/board", false, "available"],
      ],
    );
    assert.equal(views[1]?.config.options["kanban/board"]?.groupBy, stage.id);
  });

  test("has every plugin on, following its tier, and the AI Gateway as its model provider", async () => {
    for (const { manifest } of getPluginRegistry().plugins.values()) {
      const installation = await loadInstallation(workspace.organizationId, manifest.id);
      assert.equal(installation.enabled, null, manifest.id);
      assert.equal(isEnabled(manifest, installation), true, manifest.id);
    }
    const settings = await getAiSettings(workspace.organizationId);
    assert.equal(settings.provider, "gateway");
  });

  test("seeds a small sample", async () => {
    const companies = await listRecords(workspace, { object: "companies" });
    const people = await listRecords(workspace, { object: "people" });
    const deals = await listRecords(workspace, { object: "deals" });
    assert.deepEqual([companies.rows.length, people.rows.length, deals.rows.length], [3, 4, 3]);
    assert.deepEqual(companies.total, { count: 3, exact: true });
    // Every person points at a sample company, whose label resolves.
    const { objects } = await listObjects(workspace);
    const companiesObject = objects.find((object) => object.slug === "companies");
    assert.ok(companiesObject);
    const labels = people.referenceLabels[companiesObject.id] ?? {};
    assert.deepEqual(Object.values(labels).toSorted(), ["Acme Corp", "Globex", "Initech"]);
    // Each deal points at its company too, and closes the given number of days from today.
    const dealCompanies = deals.referenceLabels[companiesObject.id] ?? {};
    const { attributes } = await getObject(workspace, "deals");
    const today = Date.parse(new Date().toISOString().slice(0, 10));
    assert.deepEqual(
      deals.rows
        .map((row) => valuesBySlug(attributes, row))
        .map((deal) => [
          deal.name,
          deal.stage,
          dealCompanies[String(deal.company)],
          (Date.parse(String(deal.close_date)) - today) / 86_400_000,
        ])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      [
        ["Acme annual plan (sample)", "proposal", "Acme Corp", 30],
        ["Globex pilot (sample)", "qualified", "Globex", 45],
        ["Initech expansion (sample)", "won", "Initech", -10],
      ],
    );
  });

  test("applies the templates its registry binds: objects, views, then rows by key", async () => {
    const manifest = definePluginManifest({
      category: "data",
      contributes: {
        templates: [
          { description: "Books.", id: "reading", objects: ["authors", "books"], title: "Reading" },
        ],
      },
      description: "A test plugin.",
      icon: "box",
      id: "zz-reading",
      name: "zz-reading",
      tier: "default",
    });
    const server = definePluginServer(manifest, (api) =>
      api.templates.bind("reading", {
        objects: [
          {
            description: "Writers.",
            fields: [{ isLabel: true, label: "Name", slug: "name", type: "text" }],
            icon: "user",
            labelPlural: "Authors",
            labelSingular: "Author",
            rows: [{ key: "le-guin", values: { name: "Ursula K. Le Guin" } }],
            slug: "authors",
          },
          {
            description: "Books to read.",
            fields: [
              { isLabel: true, label: "Title", slug: "title", type: "text" },
              { label: "Author", references: "authors", slug: "author", type: "record_reference" },
              { label: "Due", slug: "due", type: "date" },
            ],
            icon: "file-text",
            labelPlural: "Books",
            labelSingular: "Book",
            rows: [{ dates: { due: 7 }, refs: { author: "le-guin" }, values: { title: "Lathe" } }],
            slug: "books",
            views: [{ config: { sorts: [{ attributeId: "due" }] }, name: "Due", type: "table" }],
          },
        ],
      }),
    );
    const core = BUNDLED_MANIFESTS.filter(({ id }) => id === "core-fields" || id === "core-views");
    const registry = createPluginRegistry([...core, manifest], {
      "core-fields": BUNDLED_SERVERS["core-fields"],
      "core-views": null,
      "zz-reading": server,
    });
    const fixture = await createTestWorkspace();
    try {
      const { organizationId } = fixture;
      await seedWorkspace(
        await db.transaction((tx) => bootstrapWorkspace(tx, organizationId, { registry })),
      );
      const { objects } = await listObjects(fixture.workspace);
      assert.deepEqual(
        objects.map((object) => object.slug),
        ["authors", "books"],
      );
      const { attributes, views } = await getObject(fixture.workspace, "books");
      const due = attributes.find((attribute) => attribute.slug === "due");
      assert.ok(due);
      assert.deepEqual(
        views.map((view) => [view.name, view.config.sorts]),
        [
          ["All books", []],
          ["Due", [{ attributeId: due.id, direction: "asc" }]],
        ],
      );
      const { referenceLabels, rows } = await listRecords(fixture.workspace, { object: "books" });
      const authors = objects.find((made) => made.slug === "authors");
      assert.ok(authors);
      assert.equal(rows.length, 1);
      const book = valuesBySlug(attributes, rows[0]);
      assert.equal(book.title, "Lathe");
      assert.equal(referenceLabels[authors.id]?.[String(book.author)], "Ursula K. Le Guin");
      const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      assert.equal(book.due, inAWeek);
    } finally {
      await fixture.remove();
    }
  });

  test("an object that doesn't exist is NOT_FOUND: nothing is set up on a read", async () => {
    await assert.rejects(
      getObject(workspace, "unicorns"),
      (error: Error) => "code" in error && error.code === "NOT_FOUND",
    );
  });

  test("a workspace whose setup fails isn't created: no row, no membership, no schema", async () => {
    const name = `Doomed ${randomUUID()}`;
    let failedId: string | undefined;
    // A trigger fails the setup of this one workspace at its first default view, once its
    // schema and tables exist; its message names the workspace, which the creation never returns.
    await withTrigger(
      "view",
      {
        body: `IF EXISTS (SELECT 1 FROM public.organization WHERE id = NEW.organization_id AND name = '${name}') THEN
                 RAISE EXCEPTION 'setup of % fails', NEW.organization_id;
               END IF;`,
      },
      () =>
        assert.rejects(createWorkspace({ id: userId, name: "Bea" }, name), (error: Error) => {
          failedId = /setup of (?<id>\S+) fails/u.exec(
            error.cause instanceof Error ? error.cause.message : error.message,
          )?.groups?.id;
          return failedId !== undefined;
        }),
    );
    assert.ok(failedId);
    assert.equal(await schemaExists(failedId), false, "its managed schema was dropped again");
    assert.equal(await db.$count(organization, eq(organization.id, failedId)), 0);
    assert.equal(await db.$count(member, eq(member.organizationId, failedId)), 0);
    assert.equal(await schemaExists(workspace.organizationId), true, "others' schemas stay");
  });
});
