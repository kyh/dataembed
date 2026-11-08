// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";
import { createRouterClient } from "@orpc/server";

import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import { fakeSession } from "../testing/session";
import { NOT_A_MEMBER_MESSAGE } from "../workspace/resolve-workspace";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  connectSalesSample,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace-fixture";

/**
 * Principals through the real router and context: workspace API keys (hash lookup, scope,
 * revocation, expiry, attribution) and sessions (membership, session-only procedures).
 */
const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });

const clientFor = async (options: Parameters<typeof createORPCContext>[0]) =>
  createRouterClient(appRouter, { context: await createORPCContext(options) });

describe("API keys and sessions through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  const insertKey = (scope: Scope, overrides: { expiresAt?: Date; revokedAt?: Date } = {}) =>
    insertTestKey(fixture, scope, { name: "Claude Code", ...overrides });

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a read key lists records and objects but can't write", async () => {
    const key = await insertKey("read");
    const client = await clientFor({ headers: bearer(key.token) });
    const page = await client.records.list({ object: "companies", workspace: fixture.slug });
    assert.equal(page.rows.length, 20);
    await assert.rejects(
      client.records.create({
        object: "companies",
        records: [{ values: {} }],
        workspace: fixture.slug,
      }),
      { code: "FORBIDDEN" },
    );
    const { objects } = await client.objects.list({ workspace: fixture.slug });
    assert.ok(objects.length > 0);
    const stored = await db.query.apiKey.findFirst({ where: { id: key.id } });
    assert.ok(stored?.lastUsedAt);
  });

  test("a write key's changes are attributed to the key", async () => {
    const key = await insertKey("write");
    const client = await clientFor({ headers: bearer(key.token) });
    const { attributes } = await client.objects.get({
      object: "companies",
      workspace: fixture.slug,
    });
    const name = attributes.find((candidate) => candidate.slug === "name");
    assert.ok(name);
    const {
      records: [record],
    } = await client.records.create({
      object: "companies",
      records: [{ values: { [name.id]: "Keyed Co" } }],
      workspace: fixture.slug,
    });
    assert.ok(record);
    const { entries } = await client.activity.list({
      object: "companies",
      recordId: record.id,
      workspace: fixture.slug,
    });
    assert.deepEqual(entries[0]?.actor, { id: key.id, name: "Claude Code", type: "api_key" });
  });

  test("revoked, expired and unknown keys are refused", async () => {
    const revoked = await insertKey("read", { revokedAt: new Date() });
    const expired = await insertKey("read", { expiresAt: new Date(Date.now() - 1000) });
    for (const token of [revoked.token, expired.token, "de_not-a-real-key"]) {
      const client = await clientFor({ headers: bearer(token) });
      await assert.rejects(client.records.list({ object: "companies", workspace: fixture.slug }), {
        code: "UNAUTHORIZED",
      });
    }
  });

  test("a bearer credential wins over a session, and one that isn't a valid key is refused", async () => {
    const session = fakeSession({
      activeOrganizationId: fixture.organizationId,
      userId: fixture.userId,
    });
    for (const token of ["de_not-a-real-key", "some-other-token", "deo_an-oauth-like-token"]) {
      const client = await clientFor({ headers: bearer(token), session });
      await assert.rejects(client.workspace.get({ workspace: fixture.slug }), {
        code: "UNAUTHORIZED",
      });
    }
  });

  test("admin work needs the admin scope, and data source DTOs carry no secrets", async () => {
    const key = await insertKey("write");
    const keyed = await clientFor({ headers: bearer(key.token) });
    await assert.rejects(keyed.apiKeys.list({ workspace: fixture.slug }), { code: "FORBIDDEN" });
    await assert.rejects(keyed.dataSources.test({ dataSource: "Sales", workspace: fixture.slug }), {
      code: "FORBIDDEN",
    });
    const sources = await keyed.dataSources.list({ workspace: fixture.slug });
    assert.deepEqual(
      sources.dataSources.map((source) => [source.name, "password" in (source.connection ?? {})]),
      [["Sales", false]],
    );
    const summary = await keyed.workspace.get({ workspace: fixture.slug });
    assert.equal(summary.workspace.role, "owner", "the key acts with its creator's role");

    const person = await clientFor({
      headers: new Headers(),
      session: fakeSession({ userId: fixture.userId }),
    });
    const { dataSources } = await person.dataSources.list({ workspace: fixture.slug });
    assert.deepEqual(
      dataSources.map((source) => [source.name, "secrets" in source]),
      [["Sales", false]],
    );
    const owner = await person.workspace.get({ workspace: fixture.slug });
    assert.deepEqual([owner.workspace.role, owner.objectCount], ["owner", 3]);
  });

  test("a person outside the workspace is refused in it, whichever they used last", async () => {
    const stranger = await createTestWorkspace("Stranger");
    try {
      const session = fakeSession({
        activeOrganizationId: fixture.organizationId,
        userId: stranger.userId,
      });
      const client = await clientFor({ headers: new Headers(), session });
      await assert.rejects(client.objects.list({ workspace: fixture.slug }), {
        code: "FORBIDDEN",
        message: NOT_A_MEMBER_MESSAGE,
      });
      const theirs = await client.workspace.get({ workspace: stranger.slug });
      assert.equal(theirs.workspace.id, stranger.organizationId);
    } finally {
      await stranger.remove();
    }
  });
});
