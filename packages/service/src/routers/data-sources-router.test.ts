// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import { openSecret } from "../crypto/secret-box";
import { dataSourceSecretAad } from "../crm/source-handles";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { customerConnection } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Members see each data source — what it is, how it's doing, what it holds — but not where it
 * connects: its connection (host, port, database, user, TLS) is for owners and admins whose call
 * may manage credentials. Credentials are sealed apart from the connection and never returned; a
 * new connection always comes with its password: the stored one is never sent anywhere else.
 */
const FIXTURE = (S: string) => `CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text);`;

/** The postgres settings a source's DTO shows, or null when they are left out. */
const postgresOf = (source: DataSource) =>
  source.connection !== null && "host" in source.connection ? source.connection : null;

/** The API as a person signed in. */
const clientOf = (userId: string) =>
  routerClientFor({ kind: "session", session: fakeSession({ name: "Someone", userId }) });

describe("data sources through the router, by role", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  /** The API as a key of the fixture's owner, with that creator role now and this scope. */
  const keyOf = (creatorRole: MemberRole, scope: Scope) =>
    routerClientFor({
      key: {
        creatorId: fixture.owner.userId,
        creatorRole,
        expiresAt: null,
        id: randomUUID(),
        name: "Script",
        organizationId: fixture.owner.organizationId,
        scope,
      },
      kind: "api_key",
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: fixture.owner.organizationId,
      role: "member",
      userId: colleague.userId,
    });
  });

  after(async () => {
    await colleague.remove();
    await fixture.remove();
    await closeTestPools();
  });

  test("the connection is stored without the password, which is sealed apart", async () => {
    const row = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });
    assert.ok(row);
    const { connection } = customerConnection(fixture.schema);
    assert.deepEqual(row.connection, {
      ca: null,
      database: connection.database,
      host: connection.host,
      port: connection.port,
      sslMode: "disable",
      username: connection.username,
    });
    assert.ok(row.secrets);
    assert.deepEqual(
      JSON.parse(openSecret(row.secrets, dataSourceSecretAad(row.organizationId, row.id))),
      { password: connection.password },
    );
  });

  test("a member gets no connection details; the rest is intact", async () => {
    const client = clientOf(colleague.userId);
    const { dataSources } = await client.dataSources.list({ workspace: fixture.owner.slug });
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    assert.equal(connected.connection, null);
    assert.equal(connected.secretsSet, true);
    assert.equal(connected.name, `Fixture ${fixture.schema}`);
    assert.equal(connected.status, "ok");
    assert.equal(connected.objectCount, 1);
    assert.deepEqual(connected.schemas, [fixture.schema]);
    const { dataSource } = await client.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    assert.equal(dataSource.connection, null);
    assert.equal(dataSource.name, connected.name);
    // By name too.
    const byName = await client.dataSources.get({
      dataSource: connected.name,
      workspace: fixture.owner.slug,
    });
    assert.equal(byName.dataSource.id, fixture.dataSourceId);
  });

  test("an admin's key gets them only with the admin scope", async () => {
    const input = { dataSource: fixture.dataSourceId, workspace: fixture.owner.slug };
    const writer = await keyOf("admin", "write").dataSources.get(input);
    assert.equal(writer.dataSource.connection, null);
    const manager = await keyOf("admin", "admin").dataSources.get(input);
    assert.equal(postgresOf(manager.dataSource)?.sslMode, "disable");
    assert.equal("password" in (manager.dataSource.connection ?? {}), false);
    // A member's key never does, whatever it holds.
    const member_ = await keyOf("member", "admin").dataSources.get(input);
    assert.equal(member_.dataSource.connection, null);
  });

  test("a new connection needs its password and a TLS mode that exists", async () => {
    const client = clientOf(fixture.owner.userId);
    const { connection } = customerConnection(fixture.schema);
    const { password: _password, ...withoutPassword } = connection;
    // Without the password the input is refused before anything runs.
    await assert.rejects(
      client.dataSources.updateConnection({
        // @ts-expect-error -- the password is required: this is what a caller without one sends.
        connection: withoutPassword,
        dataSource: fixture.dataSourceId,
        workspace: fixture.owner.slug,
      }),
      { code: "BAD_REQUEST", message: /Input validation failed/u },
    );
    await assert.rejects(
      client.dataSources.updateConnection({
        // @ts-expect-error -- `require` is gone: verify-full (with a CA when needed) or disable.
        connection: { ...connection, sslMode: "require" },
        dataSource: fixture.dataSourceId,
        workspace: fixture.owner.slug,
      }),
      { code: "BAD_REQUEST", message: /Input validation failed/u },
    );
  });

  test("a new connection is tested before it is saved, under a new secret version", async () => {
    const client = clientOf(fixture.owner.userId);
    const { connection } = customerConnection(fixture.schema);
    const stored = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    // `update` can't move it: the connection isn't part of it.
    await client.dataSources.update({
      // @ts-expect-error -- not an `update` field: dropped, as any unknown field is.
      connection: { ...connection, host: "203.0.113.9" },
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    // A wrong password is a failed test, and nothing changes.
    await assert.rejects(
      client.dataSources.updateConnection({
        connection: { ...connection, password: "not-the-password" },
        dataSource: fixture.dataSourceId,
        workspace: fixture.owner.slug,
      }),
      { code: "BAD_REQUEST" },
    );
    const unchanged = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    assert.deepEqual(
      [unchanged?.connection, unchanged?.secrets, unchanged?.secretVersion],
      [stored?.connection, stored?.secrets, stored?.secretVersion],
    );
    // The right one is tested, then sealed, under a new secret version (the old settings' pool
    // is evicted: the next call opens one under the new version).
    const { dataSource } = await client.dataSources.updateConnection({
      connection,
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    assert.equal(dataSource.status, "ok");
    const updated = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    assert.equal(updated?.secretVersion, (stored?.secretVersion ?? 0) + 1);
    assert.notEqual(updated?.secrets, stored?.secrets, "sealed afresh");
    const page = await client.records.list({ object: "customers", workspace: fixture.owner.slug });
    assert.deepEqual(page.rows, []);
  });

  test("a new connection saves the name, schemas and access mode with it, all or nothing", async () => {
    const owner = clientOf(fixture.owner.userId);
    const { connection } = customerConnection(fixture.schema);
    const input = { connection, dataSource: fixture.dataSourceId };
    const stored = await owner.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    const renamed = `Renamed ${fixture.schema}`;
    // A failed test saves none of it: not the name either.
    await assert.rejects(
      owner.dataSources.updateConnection({
        workspace: fixture.owner.slug,
        ...input,
        connection: { ...connection, password: "not-the-password" },
        name: renamed,
      }),
      { code: "BAD_REQUEST" },
    );
    const unchanged = await owner.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    assert.equal(unchanged.dataSource.name, stored.dataSource.name);
    // `update` doesn't take the access mode: changing it is a credential change.
    assert.equal(stored.dataSource.accessMode, "read_write");
    await owner.dataSources.update({
      // @ts-expect-error -- not an `update` field: dropped, as any unknown field is.
      accessMode: "read_only",
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    const kept = await owner.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    assert.equal(kept.dataSource.accessMode, "read_write");
    // All of it in one save.
    const { dataSource } = await owner.dataSources.updateConnection({
      workspace: fixture.owner.slug,
      ...input,
      accessMode: "read_only",
      name: renamed,
    });
    assert.deepEqual(
      [dataSource.name, dataSource.accessMode, dataSource.status],
      [renamed, "read_only", "ok"],
    );
    await owner.dataSources.updateConnection({
      workspace: fixture.owner.slug,
      ...input,
      accessMode: stored.dataSource.accessMode,
      name: stored.dataSource.name,
    });
  });

  test("an owner gets them", async () => {
    const client = clientOf(fixture.owner.userId);
    const { dataSources } = await client.dataSources.list({ workspace: fixture.owner.slug });
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    const settings = postgresOf(connected);
    assert.ok(settings);
    assert.equal(settings.sslMode, "disable");
    assert.equal(settings.ca, null);
    const { dataSource } = await client.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    assert.deepEqual(dataSource.connection, connected.connection);
  });
});
