// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { isConnectableKind } from "@repo/contract/data-source/kinds";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import { openSecret } from "../crypto/secret-box";
import { dataSourceSecretAad } from "../crm/sources";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, customerConnection } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";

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

describe("data sources through the router, by role", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const clientOf = (userId: string) =>
    routerClientFor(
      { kind: "session", session: fakeSession({ name: "Someone", userId }) },
      new Headers({ [WORKSPACE_HEADER]: fixture.owner.slug }),
    );

  /** The API as a key of the fixture's owner, with that creator role now and these scopes. */
  const keyOf = (creatorRole: MemberRole, scopes: Scope[]) =>
    routerClientFor({
      key: {
        creatorId: fixture.owner.userId,
        creatorRole,
        expiresAt: null,
        id: randomUUID(),
        name: "Script",
        organizationId: fixture.owner.organizationId,
        scopes,
      },
      kind: "api_key",
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE, ["customers"]);
    await bootstrapTestWorkspace(fixture.owner.organizationId);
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
    const { dataSources } = await client.dataSources.list({});
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    assert.equal(connected.connection, null);
    assert.equal(connected.secretsSet, true);
    assert.equal(connected.name, `Fixture ${fixture.schema}`);
    assert.equal(connected.status, "ok");
    assert.equal(connected.kind, "postgres");
    assert.equal(connected.objectCount, 1);
    assert.deepEqual(connected.schemas, [fixture.schema]);
    const { dataSource } = await client.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.equal(dataSource.connection, null);
    assert.equal(dataSource.name, connected.name);
    // By name too.
    const byName = await client.dataSources.get({ dataSource: connected.name });
    assert.equal(byName.dataSource.id, fixture.dataSourceId);
  });

  test("an admin's key gets them only with credentials:manage", async () => {
    const input = { dataSource: fixture.dataSourceId };
    const reader = await keyOf("admin", ["schema:read"]).dataSources.get(input);
    assert.equal(reader.dataSource.connection, null);
    const manager = await keyOf("admin", ["schema:read", "credentials:manage"]).dataSources.get(
      input,
    );
    assert.equal(postgresOf(manager.dataSource)?.sslMode, "disable");
    assert.equal("password" in (manager.dataSource.connection ?? {}), false);
    // A member's key never does, whatever it holds.
    const member_ = await keyOf("member", ["schema:read", "credentials:manage"]).dataSources.get(
      input,
    );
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
      }),
      { code: "BAD_REQUEST", message: /Input validation failed/u },
    );
    await assert.rejects(
      client.dataSources.updateConnection({
        // @ts-expect-error -- `require` is gone: verify-full (with a CA when needed) or disable.
        connection: { ...connection, sslMode: "require" },
        dataSource: fixture.dataSourceId,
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
    });
    // A wrong password is a failed test, and nothing changes.
    await assert.rejects(
      client.dataSources.updateConnection({
        connection: { ...connection, password: "not-the-password" },
        dataSource: fixture.dataSourceId,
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
    });
    assert.equal(dataSource.status, "ok");
    const updated = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    assert.equal(updated?.secretVersion, (stored?.secretVersion ?? 0) + 1);
    assert.notEqual(updated?.secrets, stored?.secrets, "sealed afresh");
    const page = await client.records.list({ object: "customers" });
    assert.deepEqual(page.rows, []);
  });

  test("a new connection saves the name, schemas and access mode with it, all or nothing", async () => {
    const owner = clientOf(fixture.owner.userId);
    const { connection } = customerConnection(fixture.schema);
    const input = { connection, dataSource: fixture.dataSourceId };
    const stored = await owner.dataSources.get({ dataSource: fixture.dataSourceId });
    const renamed = `Renamed ${fixture.schema}`;
    // A failed test saves none of it: not the name either.
    await assert.rejects(
      owner.dataSources.updateConnection({
        ...input,
        connection: { ...connection, password: "not-the-password" },
        name: renamed,
      }),
      { code: "BAD_REQUEST" },
    );
    const unchanged = await owner.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.equal(unchanged.dataSource.name, stored.dataSource.name);
    // The settings need what `update` needs: a key that may change only credentials can move the
    // source, but not rename it.
    const credentialsOnly = keyOf("admin", ["credentials:manage"]);
    await assert.rejects(
      credentialsOnly.dataSources.updateConnection({ ...input, name: renamed }),
      {
        code: "FORBIDDEN",
        message: /settings:manage/u,
      },
    );
    await credentialsOnly.dataSources.updateConnection(input);
    // Both in one save.
    const { dataSource } = await owner.dataSources.updateConnection({
      ...input,
      accessMode: "read_write",
      name: renamed,
    });
    assert.deepEqual(
      [dataSource.name, dataSource.accessMode, dataSource.status],
      [renamed, "read_write", "ok"],
    );
    await owner.dataSources.update({
      accessMode: stored.dataSource.accessMode,
      dataSource: fixture.dataSourceId,
      name: stored.dataSource.name,
    });
  });

  test("the workspace database can't be changed or disconnected", async () => {
    const owner = clientOf(fixture.owner.userId);
    const { dataSources } = await owner.dataSources.list({});
    const managed = dataSources.find((source) => !isConnectableKind(source.kind));
    assert.ok(managed);
    assert.equal(managed.secretsSet, false);
    assert.equal(managed.connection?.kind, "managed");
    const refused = { code: "BAD_REQUEST", message: /managed by dataembed/u };
    await assert.rejects(
      owner.dataSources.update({ dataSource: managed.id, name: "Mine" }),
      refused,
    );
    await assert.rejects(owner.dataSources.delete({ dataSource: managed.id }), refused);
    await assert.rejects(
      owner.dataSources.importTables({
        dataSource: managed.id,
        tables: [{ schema: "public", table: "customers" }],
      }),
      { code: "BAD_REQUEST", message: /no tables to import/u },
    );
  });

  test("an owner gets them", async () => {
    const client = clientOf(fixture.owner.userId);
    const { dataSources } = await client.dataSources.list({});
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    const settings = postgresOf(connected);
    assert.ok(settings);
    assert.equal(settings.sslMode, "disable");
    assert.equal(settings.ca, null);
    const { dataSource } = await client.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.deepEqual(dataSource.connection, connected.connection);
  });
});
