import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { createRouterClient } from "@orpc/server";

import { generateApiKey } from "../api-keys/api-key-auth";
import { ensureWorkspace } from "../crm/bootstrap";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * Principals through the real router and context: workspace API keys (hash lookup, scopes,
 * revocation, expiry, attribution) and sessions (membership, session-only procedures).
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });

const hasCode = (code: string) => (error: Error) => "code" in error && error.code === code;

const sessionFor = (userId: string, activeOrganizationId: string) => {
  const now = new Date();
  const session = {
    session: {
      activeOrganizationId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      id: "session-1",
      ipAddress: null,
      token: "token",
      updatedAt: now,
      userAgent: null,
      userId,
    },
    user: {
      createdAt: now,
      email: `${userId}@example.com`,
      emailVerified: true,
      id: userId,
      image: null,
      name: "Test User",
      updatedAt: now,
    },
  };
  return session;
};

/** Ids of a workspace's objects, read directly. */
const appRouterObjects = async (organizationId: string) => {
  const rows = await db.query.crmObject.findMany({
    columns: { id: true },
    where: { organizationId },
  });
  return new Set(rows.map((row) => row.id));
};

const clientFor = async (options: Parameters<typeof createORPCContext>[0]) =>
  createRouterClient(appRouter, { context: await createORPCContext(options) });

describe("API keys and sessions through the router", { skip }, () => {
  let fixture: TestWorkspace;

  const insertKey = async (
    scopes: Scope[],
    overrides: { expiresAt?: Date; revokedAt?: Date } = {},
  ) => {
    const generated = generateApiKey();
    const [row] = await db
      .insert(apiKey)
      .values({
        createdBy: fixture.userId,
        creatorMemberId: fixture.memberId,
        hash: generated.hash,
        name: "Claude Code",
        organizationId: fixture.organizationId,
        prefix: generated.prefix,
        scopes,
        ...overrides,
      })
      .returning();
    assert.ok(row);
    return { id: row.id, token: generated.token };
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a read-only key lists records but can't write", async () => {
    const key = await insertKey(["records:read"]);
    const client = await clientFor({ headers: bearer(key.token) });
    const page = await client.records.list({ object: "companies" });
    assert.equal(page.rows.length, 3);
    await assert.rejects(
      client.records.create({ object: "companies", records: [{ values: {} }] }),
      hasCode("FORBIDDEN"),
    );
    await assert.rejects(client.objects.list({}), hasCode("FORBIDDEN"));
    const stored = await db.query.apiKey.findFirst({ where: { id: key.id } });
    assert.ok(stored?.lastUsedAt);
  });

  test("a write key's changes are attributed to the key", async () => {
    const key = await insertKey(["records:read", "records:write", "schema:read"]);
    const client = await clientFor({ headers: bearer(key.token) });
    const { attributes } = await client.objects.get({ object: "companies" });
    const name = attributes.find((candidate) => candidate.slug === "name");
    assert.ok(name);
    const {
      records: [record],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [name.id]: "Keyed Co" } }],
    });
    assert.ok(record);
    const { events } = await client.records.events({ object: "companies", recordId: record.id });
    assert.deepEqual(events[0]?.actor, { id: key.id, name: "Claude Code", type: "api_key" });
  });

  test("revoked, expired and unknown keys are refused", async () => {
    const revoked = await insertKey(["records:read"], { revokedAt: new Date() });
    const expired = await insertKey(["records:read"], { expiresAt: new Date(Date.now() - 1000) });
    for (const token of [revoked.token, expired.token, "de_not-a-real-key"]) {
      const client = await clientFor({ headers: bearer(token) });
      await assert.rejects(client.records.list({ object: "companies" }), hasCode("UNAUTHORIZED"));
    }
  });

  test("a bearer credential wins over a session, and one that isn't a valid key is refused", async () => {
    const session = sessionFor(fixture.userId, fixture.organizationId);
    for (const token of ["de_not-a-real-key", "some-other-token", "deo_an-oauth-like-token"]) {
      const client = await clientFor({ headers: bearer(token), session });
      await assert.rejects(client.workspace.get({}), hasCode("UNAUTHORIZED"));
    }
  });

  test("admin work needs an admin scope, and data source DTOs carry no secrets", async () => {
    const key = await insertKey([
      "records:read",
      "records:write",
      "schema:read",
      "schema:write",
      "plugins:run",
    ]);
    const keyed = await clientFor({ headers: bearer(key.token) });
    await assert.rejects(keyed.apiKeys.list({}), hasCode("FORBIDDEN"));
    await assert.rejects(keyed.dataSources.test({ dataSource: "Workspace" }), hasCode("FORBIDDEN"));
    const sources = await keyed.dataSources.list({});
    assert.deepEqual(
      sources.dataSources.map((source) => [source.kind, source.host]),
      [["managed", null]],
    );
    const summary = await keyed.workspace.get({});
    assert.equal(summary.workspace.role, "owner", "the key acts with its creator's role");

    const person = await clientFor({
      headers: new Headers(),
      session: sessionFor(fixture.userId, fixture.organizationId),
    });
    const { dataSources } = await person.dataSources.list({});
    assert.deepEqual(
      dataSources.map((source) => [source.kind, source.hasPassword, "secret" in source]),
      [["managed", false, false]],
    );
    const owner = await person.workspace.get({});
    assert.deepEqual([owner.workspace.role, owner.objectCount], ["owner", 3]);
  });

  test("a person outside the workspace acts in their own instead", async () => {
    const stranger = await createTestWorkspace("Stranger");
    try {
      const client = await clientFor({
        headers: new Headers(),
        session: sessionFor(stranger.userId, fixture.organizationId),
      });
      const theirs = await client.objects.list({});
      const owners = await appRouterObjects(fixture.organizationId);
      assert.ok(theirs.objects.length > 0);
      assert.ok(theirs.objects.every((object) => !owners.has(object.id)));
    } finally {
      await stranger.remove();
    }
  });
});
