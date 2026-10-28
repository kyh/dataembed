import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import { ensureWorkspace } from "../crm/bootstrap";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace, insertTestKey } from "../testing/workspace-fixture";

/**
 * Principals through the real router and context: workspace API keys (hash lookup, scopes,
 * revocation, expiry, attribution) and sessions (membership, session-only procedures).
 */
const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });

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

describe("API keys and sessions through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  const insertKey = (scopes: Scope[], overrides: { expiresAt?: Date; revokedAt?: Date } = {}) =>
    insertTestKey(fixture, scopes, { name: "Claude Code", ...overrides });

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
      { code: "FORBIDDEN" },
    );
    await assert.rejects(client.objects.list({}), { code: "FORBIDDEN" });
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
      await assert.rejects(client.records.list({ object: "companies" }), { code: "UNAUTHORIZED" });
    }
  });

  test("a bearer credential wins over a session, and one that isn't a valid key is refused", async () => {
    const session = fakeSession({
      activeOrganizationId: fixture.organizationId,
      userId: fixture.userId,
    });
    for (const token of ["de_not-a-real-key", "some-other-token", "deo_an-oauth-like-token"]) {
      const client = await clientFor({ headers: bearer(token), session });
      await assert.rejects(client.workspace.get({}), { code: "UNAUTHORIZED" });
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
    await assert.rejects(keyed.apiKeys.list({}), { code: "FORBIDDEN" });
    await assert.rejects(keyed.dataSources.test({ dataSource: "Workspace" }), {
      code: "FORBIDDEN",
    });
    const sources = await keyed.dataSources.list({});
    assert.deepEqual(
      sources.dataSources.map((source) => [source.kind, source.host]),
      [["managed", null]],
    );
    const summary = await keyed.workspace.get({});
    assert.equal(summary.workspace.role, "owner", "the key acts with its creator's role");

    const person = await clientFor({
      headers: new Headers(),
      session: fakeSession({
        activeOrganizationId: fixture.organizationId,
        userId: fixture.userId,
      }),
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
        session: fakeSession({
          activeOrganizationId: fixture.organizationId,
          userId: stranger.userId,
        }),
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
