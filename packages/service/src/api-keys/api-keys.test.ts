import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { apiKeyWorkspace, hasCode } from "../plugins/testing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { authenticateApiKey, hashApiKey } from "./api-key-auth";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys";

/** Creating, listing and revoking keys, and what a created token authenticates as. */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

describe("API keys", { skip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Key Maker");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("creates a key whose token is shown once and authenticates with its scopes", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      expiresInDays: 30,
      name: "Claude Code",
      scopes: ["records:write", "records:read", "records:read"],
    });
    assert.match(token, /^de_[\w-]{40,}$/u);
    assert.equal(apiKey.prefix, `${token.slice(0, 7)}…`);
    assert.deepEqual(apiKey.scopes, ["records:read", "records:write"]);
    assert.equal(apiKey.createdByName, "Key Maker");
    assert.ok(apiKey.expiresAt && Date.parse(apiKey.expiresAt) > Date.now() + 29 * 86_400_000);
    assert.ok(!("hash" in apiKey));
    assert.ok(!JSON.stringify(apiKey).includes(token.slice(7)));

    const stored = await db.query.apiKey.findFirst({ where: { id: apiKey.id } });
    assert.equal(stored?.hash, hashApiKey(token));
    const auth = await authenticateApiKey(token);
    assert.deepEqual(auth, {
      key: {
        creatorRole: "owner",
        id: apiKey.id,
        name: "Claude Code",
        organizationId: fixture.organizationId,
        scopes: ["records:read", "records:write"],
      },
      ok: true,
    });
  });

  test("lists keys newest first, and a revoked key stops authenticating", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      name: "Cursor",
      scopes: ["plugins:run"],
    });
    const listed = await listApiKeys(fixture.workspace);
    assert.deepEqual(
      listed.map((key) => key.name),
      ["Cursor", "Claude Code"],
    );
    const revoked = await revokeApiKey(fixture.workspace, apiKey.id);
    assert.ok(revoked.revokedAt);
    const again = await revokeApiKey(fixture.workspace, apiKey.id);
    assert.equal(again.revokedAt, revoked.revokedAt, "revoking twice keeps the first time");
    assert.deepEqual(await authenticateApiKey(token), {
      message: "This API key has been revoked.",
      ok: false,
    });
    await assert.rejects(
      revokeApiKey(fixture.workspace, "00000000-0000-4000-8000-000000000000"),
      hasCode("NOT_FOUND"),
    );
  });

  test("keys can't manage keys", async () => {
    const key = apiKeyWorkspace(fixture.organizationId, ["records:write", "plugins:run"]);
    await assert.rejects(
      createApiKey(key, { name: "Escalation", scopes: ["schema:write"] }),
      hasCode("FORBIDDEN"),
    );
    await assert.rejects(listApiKeys(key), hasCode("FORBIDDEN"));
  });

  test("keys of another workspace are invisible", async () => {
    const other = await createTestWorkspace("Other");
    try {
      const { apiKey } = await createApiKey(other.workspace, {
        name: "Theirs",
        scopes: ["records:read"],
      });
      const mine = await listApiKeys(fixture.workspace);
      assert.ok(!mine.some((key) => key.id === apiKey.id));
      await assert.rejects(revokeApiKey(fixture.workspace, apiKey.id), hasCode("NOT_FOUND"));
    } finally {
      await other.remove();
    }
  });
});
