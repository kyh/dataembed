import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { listPluginManifests } from "../plugins/registry";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { bootstrapWorkspace, ensureWorkspace } from "./bootstrap";
import { listObjects } from "./objects";
import { listRecords } from "./records";

/**
 * Bootstrap against a real Postgres: concurrent first calls must create exactly one managed
 * source, one set of default objects and one batch of sample rows.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

describe("workspace bootstrap", { skip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("runs once under concurrent first calls", async () => {
    const outcomes = await Promise.all([
      bootstrapWorkspace(fixture.organizationId),
      bootstrapWorkspace(fixture.organizationId),
      bootstrapWorkspace(fixture.organizationId),
    ]);
    assert.equal(outcomes.filter(Boolean).length, 1);
    assert.equal(await bootstrapWorkspace(fixture.organizationId), false);
    await ensureWorkspace(fixture.organizationId);

    const sources = await db.query.dataSource.findMany({
      where: { organizationId: fixture.organizationId },
    });
    assert.deepEqual(
      sources.map((source) => source.kind),
      ["managed"],
    );
  });

  test("creates People, Companies and Deals with default views", async () => {
    const { objects } = await listObjects(fixture.workspace);
    assert.deepEqual(objects.map((object) => object.slug).toSorted(), [
      "companies",
      "deals",
      "people",
    ]);
    for (const object of objects) {
      assert.equal(object.origin, "managed");
      assert.deepEqual(object.primaryKey, ["id"]);
      assert.ok(object.canInsert && object.canUpdate && object.canDelete);
      assert.ok(object.labelAttributeId, `${object.slug} has a label attribute`);
      const views = await db.query.view.findMany({ where: { objectId: object.id } });
      assert.deepEqual(
        views.map((view) => view.name),
        [`All ${object.labelPlural.toLowerCase()}`],
      );
    }
  });

  test("installs plugins per manifest and the default AI settings", async () => {
    const installations = await db.query.pluginInstallation.findMany({
      where: { organizationId: fixture.organizationId },
    });
    assert.deepEqual(
      installations
        .map((row) => [row.pluginId, row.enabled])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      listPluginManifests()
        .map((manifest) => [manifest.id, manifest.defaultEnabled])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
    );
    const settings = await db.query.aiSettings.findFirst({
      where: { organizationId: fixture.organizationId },
    });
    assert.equal(settings?.provider, "gateway");
  });

  test("seeds a small sample once", async () => {
    const companies = await listRecords(fixture.workspace, { object: "companies" });
    const people = await listRecords(fixture.workspace, { object: "people" });
    const deals = await listRecords(fixture.workspace, { object: "deals" });
    assert.deepEqual([companies.rows.length, people.rows.length, deals.rows.length], [3, 4, 3]);
    assert.deepEqual(companies.total, { count: 3, exact: true });
    // Every person points at a sample company, whose label resolves.
    const { objects } = await listObjects(fixture.workspace);
    const companiesObject = objects.find((object) => object.slug === "companies");
    assert.ok(companiesObject);
    const labels = people.referenceLabels[companiesObject.id] ?? {};
    assert.deepEqual(Object.values(labels).toSorted(), ["Acme Corp", "Globex", "Initech"]);
  });
});
