// First: the secret box needs a key and the Sales sample is on localhost (see test-env).
import "@repo/service/testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { NextRequest } from "next/server";
import type { Scope } from "@repo/contract/access";
import { excludedOperations } from "@repo/contract/agent-catalog";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { z } from "zod";

/**
 * `/api/v1` with workspace API keys, against a real database: a key reads and writes within its
 * scope, is refused beyond it, and every operation the spec marks for people refuses it.
 * The app's test script points POSTGRES_URL at a placeholder, so this suite swaps in
 * TEST_POSTGRES_URL before the database client loads (hence the dynamic imports).
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";
if (databaseUrl) {
  process.env.POSTGRES_URL = databaseUrl;
}

const base = "http://localhost:3000/api/v1";

const errorSchema = z.object({ code: z.string(), message: z.string() });

describe("REST endpoint with a workspace API key", { skip }, async () => {
  const route = await import("./route");
  const { createApiKey, revokeApiKey } = await import("@repo/service/api-keys/api-keys");
  const fixtures = await import("@repo/service/testing/workspace-fixture");
  const { generateOpenAPISpec } = await import("@/orpc/openapi-spec");

  let fixture: Awaited<ReturnType<typeof fixtures.createTestWorkspace>>;

  /** A REST call with this key, its body naming the key's workspace. */
  const post = (path: string, token: string, body: JsonObject = {}) =>
    route.POST(
      new NextRequest(`${base}${path}`, {
        body: JSON.stringify({ ...body, workspace: fixture.slug }),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        method: "POST",
      }),
    );

  const keyWith = async (scope: Scope) => {
    const { token } = await createApiKey(fixture.workspace, { name: "Sync script", scope });
    return token;
  };

  before(async () => {
    fixture = await fixtures.createTestWorkspace();
    await fixtures.connectSalesSample(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await fixtures.closeTestPools();
  });

  test("lists and creates records within the key's scope", async () => {
    const token = await keyWith("write");
    const listed = await post("/records/list", token, { limit: 10, object: "companies" });
    assert.equal(listed.status, 200);
    const page = z
      .object({ rows: z.array(z.object({ id: z.string() })) })
      .parse(await listed.json());
    assert.equal(page.rows.length, 10);

    const described = await post("/objects/get", token, { object: "companies" });
    const schema = z
      .object({ attributes: z.array(z.object({ id: z.string(), slug: z.string() })) })
      .parse(await described.json());
    const nameId = schema.attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const created = await post("/records/create", token, {
      object: "companies",
      records: [{ values: { [nameId]: "Hooli" } }, { values: { name: "Pied Piper" } }],
    });
    assert.equal(created.status, 200);
    const { records } = z
      .object({ records: z.array(z.object({ id: z.string() })) })
      .parse(await created.json());
    assert.equal(records.length, 2);
  });

  test("refuses operations beyond the key's scope", async () => {
    const token = await keyWith("read");
    const refused = await post("/records/create", token, {
      object: "companies",
      records: [{ values: {} }],
    });
    assert.equal(refused.status, 403);
    assert.equal(
      errorSchema.parse(await refused.json()).message,
      "This key doesn't have the Write scope (write). Create a key with it.",
    );
  });

  test("every operation the spec marks for people refuses even an admin key", async () => {
    const token = await keyWith("admin");
    const spec = await generateOpenAPISpec();
    const operations = Object.entries(spec.paths ?? {}).map(([path, item]) => ({
      access: z
        .object({ callers: z.enum(["agents", "anyone", "people"]) })
        .parse(item?.post?.["x-dataembed-access"]),
      path,
    }));
    const people = operations.filter(({ access }) => access.callers === "people");
    const excluded = new Map(
      excludedOperations().map((operation) => [`/${operation.path.join("/")}`, operation]),
    );
    assert.deepEqual(new Set(people.map(({ path }) => path)), new Set(excluded.keys()));
    for (const { path } of people) {
      const response = await post(path, token);
      assert.equal(response.status, 403, path);
      assert.deepEqual(errorSchema.parse(await response.json()), {
        code: "FORBIDDEN",
        message: excluded.get(path)?.access.reason,
      });
    }
    // The rest let the key past access (to input validation, a result, or an irreversible change
    // held for approval). Empty bodies: no operation runs, beyond reads, a test of the
    // (unconfigured) model and the sample database (the workspace's, where the server has one).
    for (const { path } of operations.filter(({ access }) => access.callers !== "people")) {
      const response = await post(path, token);
      const held =
        response.status === 403 &&
        errorSchema.parse(await response.json()).code === PENDING_APPROVAL;
      assert.ok(held || ![401, 403].includes(response.status), `${path} refused the key`);
    }
  });

  test("a revoked key is unauthenticated", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      name: "Old script",
      scope: "read",
    });
    await revokeApiKey(fixture.workspace, apiKey.id);
    const response = await post("/records/list", token, { object: "companies" });
    assert.equal(response.status, 401);
    assert.equal(
      errorSchema.parse(await response.json()).message,
      "This API key has been revoked.",
    );
  });

  test("a key past its request limit gets 429 until the minute is over", async () => {
    const { randomUUID } = await import("node:crypto");
    const { eq } = await import("@repo/db");
    const { db } = await import("@repo/db/drizzle-client");
    const { rateLimit } = await import("@repo/db/drizzle-schema-auth");
    const { credentialLimitKey, RATE_LIMITS } = await import("@repo/service/rate-limit");
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      name: "Busy script",
      scope: "read",
    });
    const key = credentialLimitKey(apiKey.id);
    await db.insert(rateLimit).values({
      count: RATE_LIMITS.credential.max,
      id: randomUUID(),
      key,
      lastRequest: Date.now(),
    });
    try {
      const limited = await post("/records/list", token, { object: "companies" });
      assert.equal(limited.status, 429);
      assert.deepEqual(errorSchema.parse(await limited.json()), {
        code: "TOO_MANY_REQUESTS",
        message: RATE_LIMITS.credential.message,
      });
      await db
        .update(rateLimit)
        .set({ lastRequest: Date.now() - 61_000 })
        .where(eq(rateLimit.key, key));
      const later = await post("/records/list", token, { object: "companies" });
      assert.equal(later.status, 200);
    } finally {
      await db.delete(rateLimit).where(eq(rateLimit.key, key));
    }
  });
});
