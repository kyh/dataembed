// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { createRouterClient } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";

import type { Session } from "../auth/auth";
import { appRouter } from "../root-router";
import type { ConnectedFixture } from "../testing/connected-source";
import { connectedSuiteSkip, createConnectedFixture } from "../testing/connected-source";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Members see each data source — what it is, how it's doing, what it holds — but not where it
 * connects: host, port, database, user and TLS mode are for owners and admins.
 */
const FIXTURE = (S: string) => `CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text);`;

/** A signed-in session of `userId`, active in `organizationId`. */
const sessionOf = (userId: string, organizationId: string): Session => {
  const now = new Date();
  const id = randomUUID();
  // The organization plugin's field isn't in better-auth's inferred session type.
  const session = {
    activeOrganizationId: organizationId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    id,
    ipAddress: null,
    token: id,
    updatedAt: now,
    userAgent: null,
    userId,
  };
  const user = {
    createdAt: now,
    email: `${userId}@example.com`,
    emailVerified: true,
    id: userId,
    image: null,
    name: "Someone",
    updatedAt: now,
  };
  return { session, user };
};

/** A data source's connection fields, in one list. */
const connectionOf = (source: {
  database: string | null;
  host: string | null;
  port: number | null;
  sslMode: string | null;
  username: string | null;
}) => [source.host, source.port, source.database, source.username, source.sslMode];

describe("data sources through the router, by role", { skip: connectedSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const clientOf = (userId: string) =>
    createRouterClient(appRouter, {
      context: {
        apiKey: null,
        db,
        headers: new Headers(),
        session: sessionOf(userId, fixture.owner.organizationId),
      },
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
    const { dataSources } = await client.dataSources.list();
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    assert.deepEqual(connectionOf(connected), [null, null, null, null, null]);
    assert.equal(connected.name, `Fixture ${fixture.schema}`);
    assert.equal(connected.status, "ok");
    assert.equal(connected.kind, "postgres");
    assert.equal(connected.objectCount, 1);
    assert.deepEqual(connected.schemas, [fixture.schema]);
    const { dataSource } = await client.dataSources.get({ id: fixture.dataSourceId });
    assert.deepEqual(connectionOf(dataSource), [null, null, null, null, null]);
    assert.equal(dataSource.name, connected.name);
  });

  test("an owner gets them", async () => {
    const client = clientOf(fixture.owner.userId);
    const { dataSources } = await client.dataSources.list();
    const connected = dataSources.find((source) => source.id === fixture.dataSourceId);
    assert.ok(connected);
    for (const value of connectionOf(connected)) {
      assert.notEqual(value, null);
    }
    const { dataSource } = await client.dataSources.get({ id: fixture.dataSourceId });
    assert.equal(dataSource.sslMode, "disable");
    assert.equal(dataSource.host, connected.host);
  });
});
