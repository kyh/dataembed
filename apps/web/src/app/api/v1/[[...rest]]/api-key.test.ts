import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { NextRequest } from "next/server";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { z } from "zod";

/**
 * `/api/v1` with workspace API keys, against a real database: a key reads and writes within its
 * scopes, is refused beyond them, and every operation the spec marks session-only refuses it.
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
  const { ensureWorkspace } = await import("@repo/service/crm/bootstrap");
  const fixtures = await import("@repo/service/testing/workspace-fixture");
  const { generateOpenAPISpec, isSessionOnlyOperation } = await import("@/orpc/openapi-spec");

  let fixture: Awaited<ReturnType<typeof fixtures.createTestWorkspace>>;

  const post = (path: string, token: string, body: JsonObject = {}) =>
    route.POST(
      new NextRequest(`${base}${path}`, {
        body: JSON.stringify(body),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        method: "POST",
      }),
    );

  const keyWith = async (...scopes: ("records:read" | "records:write" | "schema:read")[]) => {
    const { token } = await createApiKey(fixture.workspace, { name: "Sync script", scopes });
    return token;
  };

  before(async () => {
    fixture = await fixtures.createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await fixtures.closeTestPools();
  });

  test("lists and creates records within the key's scopes", async () => {
    const token = await keyWith("records:read", "records:write", "schema:read");
    const listed = await post("/records/list", token, { limit: 10, object: "companies" });
    assert.equal(listed.status, 200);
    const page = z
      .object({ rows: z.array(z.object({ id: z.string() })) })
      .parse(await listed.json());
    assert.equal(page.rows.length, 3);

    const described = await post("/objects/get", token, { object: "companies" });
    const schema = z
      .object({ attributes: z.array(z.object({ id: z.string(), slug: z.string() })) })
      .parse(await described.json());
    const nameId = schema.attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const created = await post("/records/create", token, {
      object: "companies",
      values: { [nameId]: "Hooli" },
    });
    assert.equal(created.status, 200);
  });

  test("refuses operations beyond the key's scopes", async () => {
    const token = await keyWith("records:read");
    const refused = await post("/records/create", token, { object: "companies", values: {} });
    assert.equal(refused.status, 403);
    assert.match(errorSchema.parse(await refused.json()).message, /"records:write" scope/u);
  });

  test("every operation the spec marks session-only refuses even a full-scope key", async () => {
    const token = await keyWith("records:read", "records:write", "schema:read");
    const spec = await generateOpenAPISpec();
    const paths = Object.keys(spec.paths ?? {});
    const sessionOnly = paths.filter(isSessionOnlyOperation);
    assert.ok(sessionOnly.length > 10);
    for (const path of sessionOnly) {
      const response = await post(path, token);
      assert.equal(response.status, 403, path);
      assert.match(errorSchema.parse(await response.json()).message, /API keys can't/u, path);
    }
    // And the rest are not session-only: the key gets past authentication (to a scope check,
    // input validation or a result).
    for (const path of paths.filter((candidate) => !isSessionOnlyOperation(candidate))) {
      const response = await post(path, token);
      const body = errorSchema.safeParse(await response.json());
      assert.ok(
        !(body.success && /API keys can't/u.test(body.data.message)),
        `${path} refused an API key as session-only`,
      );
    }
  });

  test("a revoked key is unauthenticated", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      name: "Old script",
      scopes: ["records:read"],
    });
    await revokeApiKey(fixture.workspace, apiKey.id);
    const response = await post("/records/list", token, { object: "companies" });
    assert.equal(response.status, 401);
    assert.equal(
      errorSchema.parse(await response.json()).message,
      "This API key has been revoked.",
    );
  });
});
