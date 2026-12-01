import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { createRouterClient } from "@orpc/server";
import type { Scope } from "@repo/contract/access";
import { runInOrder } from "@repo/contract/run-in-order";
import { db } from "@repo/db/drizzle-client";

import { createORPCContext } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { fakeSession } from "../testing/session.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture.ts";

const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });

const clientFor = async (options: Parameters<typeof createORPCContext>[0]) =>
  createRouterClient(appRouter, { context: await createORPCContext(options) });

describe("API keys and sessions through the router", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  const insertKey = async (scope: Scope) =>
    await insertTestKey(fixture, scope, { name: "Claude Code" });

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.workspaceId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a read key lists records and objects but can't write", async () => {
    const key = await insertKey("read");
    const client = await clientFor({ headers: bearer(key.token) });
    const page = await client.records.list({ object: "companies", workspace: fixture.slug });
    assert.equal(page.records.length, 20);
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
    await until(async () => {
      const stored = await db.query.apiKeys.findFirst({ where: { id: key.id } });

      return Boolean(stored?.lastRequest);
    }, "the plugin records the key's last request");
  });

  test("a write key's changes are attributed to the key", async () => {
    const key = await insertKey("write");
    const client = await clientFor({ headers: bearer(key.token) });

    const { fields } = await client.objects.get({
      object: "companies",
      workspace: fixture.slug,
    });

    const name = fields.find((candidate) => candidate.slug === "name");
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

    assert.deepEqual(entries[0]?.actor, { id: key.id, name: "Claude Code", kind: "api_key" });
  });

  test("a bearer credential wins over a session, and one that isn't a valid key is refused", async () => {
    const session = fakeSession({
      lastWorkspaceId: fixture.workspaceId,
      userId: fixture.userId,
    });

    await runInOrder(
      ["de_not-a-real-key", "some-other-token", "deo_an-oauth-like-token"],
      async (token) => {
        const client = await clientFor({ headers: bearer(token), session });
        await assert.rejects(client.workspaces.get({ workspace: fixture.slug }), {
          code: "UNAUTHORIZED",
        });
      },
    );
  });
});
