import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { getAiSettings } from "../ai/ai-settings";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { isPluginEnabled } from "../plugins/installation-store";
import { getPluginRegistry } from "../plugins/registry";
import { dbSuiteSkip } from "../testing/db-suite";
import { closeTestPools } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { getObject, listObjects } from "./objects";
import { listRecords } from "./records";
import { createWorkspace } from "./team";

/** Whether the managed schema of workspace `organizationId` exists. */
const schemaExists = async (organizationId: string) => {
  const [row] = await db.execute<{ found: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = ${managedSchemaName(organizationId)}) AS "found"`,
  );
  return row?.found === true;
};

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
  });

  test("a new workspace has its managed source, and People, Companies and Deals with views", async () => {
    const sources = await db.query.dataSource.findMany({
      where: { organizationId: workspace.organizationId },
    });
    assert.deepEqual(
      sources.map((source) => source.kind),
      ["managed"],
    );
    const { objects } = await listObjects(workspace);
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
      const { attributes } = await getObject(workspace, object.id);
      assert.equal(
        object.visibleFieldCount,
        attributes.filter((attribute) => !attribute.isHidden).length,
        `${object.slug} counts the fields it shows`,
      );
      const views = await db.query.view.findMany({ where: { objectId: object.id } });
      assert.deepEqual(
        views.map((view) => view.name),
        [`All ${object.labelPlural.toLowerCase()}`],
      );
    }
  });

  test("has each plugin on as its manifest says, and the AI Gateway as its model provider", async () => {
    for (const { manifest } of getPluginRegistry().plugins.values()) {
      assert.equal(
        await isPluginEnabled(workspace.organizationId, manifest.id),
        manifest.defaultEnabled,
        manifest.id,
      );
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
  });

  test("an object that doesn't exist is NOT_FOUND: nothing is set up on a read", async () => {
    await assert.rejects(
      getObject(workspace, "unicorns"),
      (error: Error) => "code" in error && error.code === "NOT_FOUND",
    );
  });

  test("a workspace whose setup fails isn't created: no row, no membership, no schema", async () => {
    const name = `Doomed ${randomUUID()}`;
    // A trigger fails the setup of this one workspace at its first default view, once its
    // schema and tables exist; its message names the workspace, which the creation never returns.
    const failSetup = `fail_doomed_setup_${randomUUID().replaceAll("-", "")}`;
    await db.execute(
      sql.raw(`
        CREATE FUNCTION ${failSetup}() RETURNS trigger AS $$
        BEGIN
          IF EXISTS (SELECT 1 FROM organization WHERE id = NEW.organization_id AND name = '${name}') THEN
            RAISE EXCEPTION 'setup of % fails', NEW.organization_id;
          END IF;
          RETURN NEW;
        END $$ LANGUAGE plpgsql`),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER ${failSetup} BEFORE INSERT ON "view" FOR EACH ROW EXECUTE FUNCTION ${failSetup}()`,
      ),
    );
    let failedId: string | undefined;
    try {
      await assert.rejects(createWorkspace({ id: userId, name: "Bea" }, name), (error: Error) => {
        failedId = /setup of (?<id>\S+) fails/u.exec(
          error.cause instanceof Error ? error.cause.message : error.message,
        )?.groups?.id;
        return failedId !== undefined;
      });
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${failSetup} ON "view"`));
      await db.execute(sql.raw(`DROP FUNCTION ${failSetup}()`));
    }
    assert.ok(failedId);
    assert.equal(await schemaExists(failedId), false, "its managed schema was dropped again");
    assert.equal(await db.$count(organization, eq(organization.id, failedId)), 0);
    assert.equal(await db.$count(member, eq(member.organizationId, failedId)), 0);
    assert.equal(await schemaExists(workspace.organizationId), true, "others' schemas stay");
  });
});
