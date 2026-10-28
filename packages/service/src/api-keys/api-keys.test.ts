import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { db } from "@repo/db/drizzle-client";

import { hasCode } from "../plugins/testing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { apiKeyWorkspace } from "../workspace/resolve-workspace";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { authenticateApiKey, hashApiKey } from "./api-key-auth";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys";

/**
 * Creating, listing and revoking keys, what a created token authenticates as, and that no key is
 * more than what made it (the person's role, the issuing key's scopes, expiry and lifetime).
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const DAY_MS = 86_400_000;

/** The workspace context the key `token` acts with, as a request bearing it would. */
const keyContext = async (token: string): Promise<WorkspaceContext> => {
  const auth = await authenticateApiKey(token);
  assert.ok(auth.ok, auth.ok ? "" : auth.message);
  return apiKeyWorkspace(auth.key);
};

const makeKey = (by: WorkspaceContext, name: string, scopes: Scope[], days?: number) =>
  createApiKey(by, { expiresInDays: days, name, scopes });

const revokedAt = async (id: string) => {
  const row = await db.query.apiKey.findFirst({ columns: { revokedAt: true }, where: { id } });
  return row?.revokedAt ?? null;
};

describe("API keys", { skip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Key Maker");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  /** The owner's context with another role, as the person would act after a role change. */
  const asRole = (role: "admin" | "member") =>
    createWorkspaceContext({ ...fixture.workspace, role });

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
    assert.equal(apiKey.issuedByName, null);
    assert.ok(apiKey.expiresAt && Date.parse(apiKey.expiresAt) > Date.now() + 29 * DAY_MS);
    assert.ok(!("hash" in apiKey));
    assert.ok(!JSON.stringify(apiKey).includes(token.slice(7)));

    const stored = await db.query.apiKey.findFirst({ where: { id: apiKey.id } });
    assert.equal(stored?.hash, hashApiKey(token));
    const auth = await authenticateApiKey(token);
    assert.deepEqual(auth, {
      key: {
        creatorId: fixture.userId,
        creatorRole: "owner",
        expiresAt: stored?.expiresAt,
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

  test("a key is named by its name when only one key has it, else by its id", async () => {
    const first = await createApiKey(fixture.workspace, {
      name: "Zapier",
      scopes: ["records:read"],
    });
    const second = await createApiKey(fixture.workspace, {
      name: "zapier",
      scopes: ["records:read"],
    });
    await assert.rejects(revokeApiKey(fixture.workspace, "ZAPIER"), hasCode("BAD_REQUEST"));
    await assert.rejects(revokeApiKey(fixture.workspace, "Make.com"), hasCode("NOT_FOUND"));
    const byId = await revokeApiKey(fixture.workspace, first.apiKey.id);
    assert.ok(byId.revokedAt);
    // Revoked keys don't count while an unrevoked one has the name.
    const byName = await revokeApiKey(fixture.workspace, "Zapier");
    assert.equal(byName.id, second.apiKey.id);
    assert.ok(byName.revokedAt);
  });

  test("a scope reaches a key only from a person whose role reaches its grant role", async () => {
    await assert.rejects(
      makeKey(asRole("member"), "Member's", ["records:read", "settings:manage"]),
      (error: Error) =>
        hasCode("FORBIDDEN")(error) &&
        error.message ===
          "Only owners and admins can grant Admin: manage settings (settings:manage).",
    );
    await assert.rejects(
      makeKey(asRole("admin"), "Admin's", ["workspace:delete"]),
      (error: Error) =>
        hasCode("FORBIDDEN")(error) &&
        error.message === "Only an owner can grant Owner: delete workspace (workspace:delete).",
    );
    const admins = await makeKey(asRole("admin"), "Admin's", ["settings:manage", "team:manage"]);
    assert.deepEqual(admins.apiKey.scopes, ["settings:manage", "team:manage"]);
    const owners = await makeKey(fixture.workspace, "Owner's", ["workspace:delete"]);
    assert.deepEqual(owners.apiKey.scopes, ["workspace:delete"]);
  });

  test("a key makes only keys within itself: its scopes, its expiry, its name as issuer", async () => {
    const parent = await makeKey(
      fixture.workspace,
      "Agent",
      ["records:read", "records:write", "credentials:manage"],
      10,
    );
    const agent = await keyContext(parent.token);
    await assert.rejects(
      makeKey(agent, "Wider", ["records:read", "schema:write", "settings:manage"]),
      (error: Error) =>
        hasCode("FORBIDDEN")(error) &&
        error.message ===
          "This key doesn't have Change schema (schema:write), Admin: manage settings (settings:manage), so a key it makes can't have them either.",
    );

    const parentExpiry = Date.parse(parent.apiKey.expiresAt ?? "");
    const longer = await makeKey(agent, "Longer", ["records:read"], 365);
    assert.equal(Date.parse(longer.apiKey.expiresAt ?? ""), parentExpiry, "capped at the parent's");
    const forever = await makeKey(agent, "Forever", ["records:read"]);
    assert.equal(Date.parse(forever.apiKey.expiresAt ?? ""), parentExpiry);
    const shorter = await makeKey(agent, "Shorter", ["records:write"], 1);
    assert.ok(Date.parse(shorter.apiKey.expiresAt ?? "") < parentExpiry, "a shorter one stays");
    assert.equal(longer.apiKey.issuedByName, "Agent");
    assert.equal(longer.apiKey.createdByName, "Key Maker", "made for the key's creator");
    const listed = await listApiKeys(fixture.workspace);
    assert.equal(listed.find((key) => key.id === longer.apiKey.id)?.issuedByName, "Agent");
  });

  test("revoking a key revokes every key issued through it, through every generation", async () => {
    const parent = await makeKey(fixture.workspace, "Parent", [
      "records:read",
      "credentials:manage",
    ]);
    const parentContext = await keyContext(parent.token);
    const child = await makeKey(parentContext, "Child", ["records:read", "credentials:manage"]);
    const grandchild = await makeKey(await keyContext(child.token), "Grandchild", ["records:read"]);
    const unrelated = await makeKey(fixture.workspace, "Unrelated", ["records:read"]);
    const otherChild = await makeKey(parentContext, "Other child", ["records:read"]);

    await revokeApiKey(fixture.workspace, child.apiKey.id);
    assert.ok(await revokedAt(child.apiKey.id));
    assert.ok(await revokedAt(grandchild.apiKey.id), "the grandchild goes with its parent");
    assert.equal(await revokedAt(parent.apiKey.id), null, "the issuer stays");
    assert.equal(await revokedAt(otherChild.apiKey.id), null, "and so does its other child");

    const revoked = await revokeApiKey(fixture.workspace, parent.apiKey.id);
    assert.ok(revoked.revokedAt);
    assert.ok(await revokedAt(otherChild.apiKey.id));
    assert.equal(await revokedAt(unrelated.apiKey.id), null, "an unrelated key stays");
    for (const token of [parent.token, child.token, grandchild.token, otherChild.token]) {
      assert.deepEqual(await authenticateApiKey(token), {
        message: "This API key has been revoked.",
        ok: false,
      });
    }
    const stillValid = await authenticateApiKey(unrelated.token);
    assert.equal(stillValid.ok, true);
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
