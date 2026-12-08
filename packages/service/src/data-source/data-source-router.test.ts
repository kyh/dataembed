import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { db } from "@repo/db/drizzle-client";
import { members } from "@repo/db/drizzle-schema-auth";

import { openSecret } from "../crypto/secret-box.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { sourceConnection } from "../testing/source-database.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  createTestWorkspace,
  testKeyPrincipal,
} from "../testing/workspace.fixture.ts";
import { dataSourceSecretAad } from "./secrets.ts";

const FIXTURE = (S: string) => `CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text);`;

const postgresOf = (source: DataSource) =>
  source.connection !== null && "host" in source.connection ? source.connection : null;

describe("data sources through the router, by role", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const keyOf = (creatorRole: MemberRole, scope: Scope) =>
    routerClientFor(testKeyPrincipal(fixture.owner, scope, creatorRole));

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "member",
      userId: colleague.userId,
      workspaceId: fixture.owner.workspaceId,
    });
  });

  after(async () => {
    await colleague.remove();
    await fixture.remove();
    await closeTestPools();
  });

  test("the connection is stored without the password, which is sealed apart", async () => {
    const row = await db.query.dataSources.findFirst({ where: { id: fixture.dataSourceId } });
    assert.ok(row);
    const { connection } = await sourceConnection(fixture.schema);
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
      JSON.parse(await openSecret(row.secrets, dataSourceSecretAad(row.workspaceId, row.id))),
      { password: connection.password },
    );
  });

  test("a member gets no connection details; the rest is intact", async () => {
    const client = sessionClientFor(colleague.userId);
    const { dataSources } = await client.dataSources.list({ workspace: fixture.owner.slug });
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    assert.equal(connected.connection, null);
    assert.equal(connected.secretsSet, true);
    assert.equal(connected.name, `Fixture ${fixture.schema}`);
    assert.equal(connected.health.state, "ok");
    assert.equal(connected.objectCount, 1);
    assert.deepEqual(connected.schemas, [fixture.schema]);

    const { dataSource } = await client.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });

    assert.equal(dataSource.connection, null);
    assert.equal(dataSource.name, connected.name);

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
    const member_ = await keyOf("member", "admin").dataSources.get(input);
    assert.equal(member_.dataSource.connection, null);
  });

  test("a new connection needs its password", async () => {
    const client = sessionClientFor(fixture.owner.userId);
    const { connection } = await sourceConnection(fixture.schema);
    const { password: _password, ...withoutPassword } = connection;
    await assert.rejects(
      client.dataSources.updateConnection({
        // @ts-expect-error -- the password is required: this is what a caller without one sends.
        connection: withoutPassword,
        dataSource: fixture.dataSourceId,
        workspace: fixture.owner.slug,
      }),
      { code: "BAD_REQUEST", message: /Input validation failed/u },
    );
  });

  test("a new connection is tested before it is saved, under a new secret version", async () => {
    const client = sessionClientFor(fixture.owner.userId);
    const { connection } = await sourceConnection(fixture.schema);

    const stored = await db.query.dataSources.findFirst({
      where: { id: fixture.dataSourceId },
    });

    await client.dataSources.update({
      // @ts-expect-error -- not an `update` field: dropped, as any unknown field is.
      connection: { ...connection, host: "203.0.113.9" },
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });
    await assert.rejects(
      client.dataSources.updateConnection({
        connection: { ...connection, password: "not-the-password" },
        dataSource: fixture.dataSourceId,
        workspace: fixture.owner.slug,
      }),
      { code: "BAD_REQUEST" },
    );

    const unchanged = await db.query.dataSources.findFirst({
      where: { id: fixture.dataSourceId },
    });

    assert.deepEqual(
      [unchanged?.connection, unchanged?.secrets, unchanged?.connectionVersion],
      [stored?.connection, stored?.secrets, stored?.connectionVersion],
    );

    const { dataSource } = await client.dataSources.updateConnection({
      connection,
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });

    assert.equal(dataSource.health.state, "ok");

    const updated = await db.query.dataSources.findFirst({
      where: { id: fixture.dataSourceId },
    });

    assert.equal(updated?.connectionVersion, (stored?.connectionVersion ?? 0) + 1);
    assert.notEqual(updated?.secrets, stored?.secrets, "sealed afresh");
    const page = await client.records.list({ object: "customers", workspace: fixture.owner.slug });
    assert.deepEqual(page.records, []);
  });

  test("a new connection saves the name, schemas and access mode with it, all or nothing", async () => {
    const owner = sessionClientFor(fixture.owner.userId);
    const { connection } = await sourceConnection(fixture.schema);
    const input = { connection, dataSource: fixture.dataSourceId };

    const stored = await owner.dataSources.get({
      dataSource: fixture.dataSourceId,
      workspace: fixture.owner.slug,
    });

    const renamed = `Renamed ${fixture.schema}`;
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

    const { dataSource } = await owner.dataSources.updateConnection({
      workspace: fixture.owner.slug,
      ...input,
      accessMode: "read_only",
      name: renamed,
    });

    assert.deepEqual(
      [dataSource.name, dataSource.accessMode, dataSource.health.state],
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
    const client = sessionClientFor(fixture.owner.userId);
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
