// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, customerConnection } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Members see each data source — what it is, how it's doing, what it holds — but not where it
 * connects: host, port, database, user and TLS mode are for owners and admins whose call may
 * manage credentials. A new endpoint always comes with its password: the stored one is never sent
 * anywhere else.
 */
const FIXTURE = (S: string) => `CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text);`;

/** A data source's connection fields, in one list. */
const connectionOf = (source: {
  database: string | null;
  host: string | null;
  port: number | null;
  sslMode: string | null;
  username: string | null;
}) => [source.host, source.port, source.database, source.username, source.sslMode];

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

  test("a member gets no connection details; the rest is intact", async () => {
    const client = clientOf(colleague.userId);
    const { dataSources } = await client.dataSources.list({});
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    assert.deepEqual(connectionOf(connected), [null, null, null, null, null]);
    assert.equal(connected.name, `Fixture ${fixture.schema}`);
    assert.equal(connected.status, "ok");
    assert.equal(connected.kind, "postgres");
    assert.equal(connected.objectCount, 1);
    assert.deepEqual(connected.schemas, [fixture.schema]);
    const { dataSource } = await client.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.deepEqual(connectionOf(dataSource), [null, null, null, null, null]);
    assert.equal(dataSource.name, connected.name);
    // By name too.
    const byName = await client.dataSources.get({ dataSource: connected.name });
    assert.equal(byName.dataSource.id, fixture.dataSourceId);
  });

  test("an admin's key gets them only with credentials:manage", async () => {
    const input = { dataSource: fixture.dataSourceId };
    const reader = await keyOf("admin", ["schema:read"]).dataSources.get(input);
    assert.deepEqual(connectionOf(reader.dataSource), [null, null, null, null, null]);
    const manager = await keyOf("admin", ["schema:read", "credentials:manage"]).dataSources.get(
      input,
    );
    assert.equal(manager.dataSource.sslMode, "disable");
    // A member's key never does, whatever it holds.
    const member_ = await keyOf("member", ["schema:read", "credentials:manage"]).dataSources.get(
      input,
    );
    assert.deepEqual(connectionOf(member_.dataSource), [null, null, null, null, null]);
  });

  test("a new endpoint needs its password, and is tested before it is saved", async () => {
    const client = clientOf(fixture.owner.userId);
    const connection = customerConnection(fixture.schema);
    const stored = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    const endpoint = {
      dataSource: fixture.dataSourceId,
      database: connection.database,
      host: connection.host,
      port: connection.port,
      sslMode: connection.sslMode,
      username: connection.username,
    };
    // Without the password the input is refused before anything runs.
    await assert.rejects(
      // @ts-expect-error -- the password is required: this is what a caller without one sends.
      client.dataSources.updateConnection(endpoint),
      { code: "BAD_REQUEST" },
    );
    // `update` can't move it: connection fields aren't part of it.
    await client.dataSources.update({
      dataSource: fixture.dataSourceId,
      // @ts-expect-error -- not an `update` field: dropped, as any unknown field is.
      host: "203.0.113.9",
    });
    // A wrong password is a failed test, and nothing changes.
    await assert.rejects(
      client.dataSources.updateConnection({ ...endpoint, password: "not-the-password" }),
      { code: "BAD_REQUEST" },
    );
    const unchanged = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    assert.deepEqual(
      [unchanged?.host, unchanged?.secret, unchanged?.secretVersion],
      [stored?.host, stored?.secret, stored?.secretVersion],
    );
    // The right one is tested, then sealed, under a new secret version.
    const { dataSource } = await client.dataSources.updateConnection({
      ...endpoint,
      password: connection.password,
    });
    assert.equal(dataSource.status, "ok");
    const updated = await db.query.dataSource.findFirst({
      where: { id: fixture.dataSourceId },
    });
    assert.equal(updated?.secretVersion, (stored?.secretVersion ?? 0) + 1);
    assert.equal(updated?.host, connection.host);
  });

  test("a new endpoint saves the name, schemas and access mode with it, all or nothing", async () => {
    const owner = clientOf(fixture.owner.userId);
    const connection = customerConnection(fixture.schema);
    const endpoint = {
      dataSource: fixture.dataSourceId,
      database: connection.database,
      host: connection.host,
      password: connection.password,
      port: connection.port,
      sslMode: connection.sslMode,
      username: connection.username,
    };
    const stored = await owner.dataSources.get({ dataSource: fixture.dataSourceId });
    const renamed = `Renamed ${fixture.schema}`;
    // A failed test saves none of it: not the name either.
    await assert.rejects(
      owner.dataSources.updateConnection({
        ...endpoint,
        name: renamed,
        password: "not-the-password",
      }),
      { code: "BAD_REQUEST" },
    );
    const unchanged = await owner.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.equal(unchanged.dataSource.name, stored.dataSource.name);
    // The settings need what `update` needs: a key that may change only credentials can move the
    // source, but not rename it.
    const credentialsOnly = keyOf("admin", ["credentials:manage"]);
    await assert.rejects(
      credentialsOnly.dataSources.updateConnection({ ...endpoint, name: renamed }),
      {
        code: "FORBIDDEN",
        message: /settings:manage/u,
      },
    );
    await credentialsOnly.dataSources.updateConnection(endpoint);
    // Both in one save.
    const { dataSource } = await owner.dataSources.updateConnection({
      ...endpoint,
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

  test("an owner gets them", async () => {
    const client = clientOf(fixture.owner.userId);
    const { dataSources } = await client.dataSources.list({});
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    for (const value of connectionOf(connected)) {
      assert.notEqual(value, null);
    }
    const { dataSource } = await client.dataSources.get({ dataSource: fixture.dataSourceId });
    assert.equal(dataSource.sslMode, "disable");
    assert.equal(dataSource.host, connected.host);
  });
});
