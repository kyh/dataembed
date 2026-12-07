import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { defaultKeyHasher } from "@better-auth/api-key";
import type { Scope } from "@repo/contract/access";
import type { ApiKey } from "@repo/contract/api-key/api-key-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { apiKeys } from "@repo/db/drizzle-schema-auth";

import { createWorkspaceApiKey } from "../auth/api-key-plugin.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, violatesCheck } from "../testing/errors.ts";
import { backendOf, waiterOn } from "../testing/row-locks.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context.ts";
import { authenticateApiKey } from "./api-key-auth.ts";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys.ts";

const DAY_MS = 86_400_000;

const lapse = (id: string) =>
  db
    .update(apiKeys)
    .set({ expiresAt: new Date(Date.now() - DAY_MS) })
    .where(eq(apiKeys.id, id));

const keptFromExpirySweeps = async <T>(id: string, run: () => Promise<T>) =>
  await db.transaction(async (tx) => {
    await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.id, id)).for("key share");

    return await run();
  });

const keyContext = async (token: string) => {
  const auth = await authenticateApiKey(token);
  assert.ok(auth.ok, auth.ok ? "" : auth.message);

  return credentialWorkspace({ key: auth.key, kind: "api_key" });
};

const issuanceOf = (apiKeyId: string) =>
  db.query.apiKeyIssuances.findFirst({ where: { apiKeyId } });

const makeKey = async (by: WorkspaceContext, name: string, scope: Scope, days?: number) =>
  await createApiKey(by, { expiresInDays: days, name, scope });

const expiryOf = (key: ApiKey) => {
  assert.equal(key.status, "active");

  return key.status === "active" ? Date.parse(key.expiresAt ?? "") : Number.NaN;
};

describe("API keys", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Key Maker");
  });

  after(async () => {
    await fixture.remove();
  });

  const asRole = (role: "admin" | "member") =>
    sessionWorkspace({ id: fixture.userId, name: "Key Maker" }, fixture.workspaceId, role);

  const statusOf = async (id: string, workspace: WorkspaceContext = fixture.workspace) => {
    const listed = await listApiKeys(workspace);

    return listed.find((key) => key.id === id)?.status;
  };

  test("creates a key whose token is shown once and authenticates with its scope", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      expiresInDays: 30,
      name: "Claude Code",
      scope: "write",
    });

    assert.match(token, /^de_[\w-]{40,}$/u);
    assert.equal(apiKey.prefix, `${token.slice(0, 7)}…`);
    assert.equal(apiKey.status, "active");
    assert.equal(apiKey.scope, "write");
    assert.equal(apiKey.createdByName, "Key Maker");
    assert.equal(apiKey.issuedByName, null);
    assert.ok(expiryOf(apiKey) > Date.now() + 29 * DAY_MS);
    assert.ok(!("hash" in apiKey));
    assert.ok(!JSON.stringify(apiKey).includes(token.slice(7)));

    const stored = await db.query.apiKeys.findFirst({ where: { id: apiKey.id } });
    assert.equal(stored?.key, await defaultKeyHasher(token), "only the token's hash is stored");
    const auth = await authenticateApiKey(token);
    assert.deepEqual(auth, {
      key: {
        creatorId: fixture.userId,
        creatorRole: "owner",
        id: apiKey.id,
        name: "Claude Code",
        scope: "write",
        workspaceId: fixture.workspaceId,
      },
      ok: true,
    });
  });

  test("lists keys newest first, and a revoked key stops authenticating", async () => {
    const { apiKey, token } = await createApiKey(fixture.workspace, {
      name: "Cursor",
      scope: "read",
    });

    const listed = await listApiKeys(fixture.workspace);
    assert.deepEqual(
      listed.map((key) => key.name),
      ["Cursor", "Claude Code"],
    );
    const revoked = await revokeApiKey(fixture.workspace, apiKey.id);
    assert.equal(revoked.status, "revoked");
    assert.ok(revoked.status === "revoked" && revoked.revokedAt);
    const again = await revokeApiKey(fixture.workspace, apiKey.id);
    assert.deepEqual(again, revoked, "revoking twice changes nothing");
    assert.deepEqual(await authenticateApiKey(token), {
      message: "This API key has been revoked.",
      ok: false,
    });
    await assert.rejects(revokeApiKey(fixture.workspace, "no-such-key"), { code: "NOT_FOUND" });
  });

  test("a key is named by its name when only one key has it, else by its id", async () => {
    const first = await createApiKey(fixture.workspace, {
      name: "Zapier",
      scope: "read",
    });

    const second = await createApiKey(fixture.workspace, {
      name: "zapier",
      scope: "read",
    });

    await assert.rejects(revokeApiKey(fixture.workspace, "ZAPIER"), {
      code: "BAD_REQUEST",
      message: /, active; /u,
    });
    await assert.rejects(revokeApiKey(fixture.workspace, "Make.com"), { code: "NOT_FOUND" });
    const byId = await revokeApiKey(fixture.workspace, first.apiKey.id);
    assert.equal(byId.status, "revoked");
    const byName = await revokeApiKey(fixture.workspace, "Zapier");
    assert.equal(byName.id, second.apiKey.id);
    assert.equal(byName.status, "revoked");
  });

  test("an id names its key even when an active key has it as its name", async () => {
    const revoked = await createApiKey(fixture.workspace, { name: "Old", scope: "read" });
    await revokeApiKey(fixture.workspace, revoked.apiKey.id);

    const namesake = await createApiKey(fixture.workspace, {
      name: revoked.apiKey.id,
      scope: "read",
    });

    const found = await revokeApiKey(fixture.workspace, revoked.apiKey.id);
    assert.equal(found.id, revoked.apiKey.id);
    const listed = await listApiKeys(fixture.workspace);
    const active = listed.find((key) => key.id === namesake.apiKey.id);
    assert.equal(active?.status, "active");
  });

  test("a scope reaches a key only from a person whose role's ceiling reaches it", async () => {
    await assert.rejects(makeKey(asRole("member"), "Member's", "admin"), {
      code: "FORBIDDEN",
      message: "Only owners and admins can grant Admin (admin).",
    });
    const members = await makeKey(asRole("member"), "Member's", "write");
    assert.equal(members.apiKey.scope, "write");
    const admins = await makeKey(asRole("admin"), "Admin's", "admin");
    assert.equal(admins.apiKey.scope, "admin");
  });

  test("a key makes only keys within itself: its scope, its expiry, its name as issuer", async () => {
    const parent = await makeKey(fixture.workspace, "Agent", "write", 10);
    const agent = await keyContext(parent.token);
    await assert.rejects(makeKey(agent, "Wider", "admin"), {
      code: "FORBIDDEN",
      message: "This key doesn't have Admin (admin), so a key it makes can't have it either.",
    });

    const parentExpiry = expiryOf(parent.apiKey);
    const longer = await makeKey(agent, "Longer", "read", 365);
    assert.equal(expiryOf(longer.apiKey), parentExpiry, "capped at the parent's");
    const forever = await makeKey(agent, "Forever", "read");
    assert.equal(expiryOf(forever.apiKey), parentExpiry);
    const shorter = await makeKey(agent, "Shorter", "write", 1);
    assert.ok(expiryOf(shorter.apiKey) < parentExpiry, "a shorter one stays");
    assert.equal(longer.apiKey.issuedByName, "Agent");
    assert.equal(longer.apiKey.createdByName, "Key Maker", "made for the key's creator");
    const listed = await listApiKeys(fixture.workspace);
    assert.equal(listed.find((key) => key.id === longer.apiKey.id)?.issuedByName, "Agent");
  });

  test("revoking a key revokes every key issued through it, through every generation", async () => {
    const parent = await makeKey(fixture.workspace, "Parent", "admin");
    const parentContext = await keyContext(parent.token);
    const child = await makeKey(parentContext, "Child", "admin");
    const grandchild = await makeKey(await keyContext(child.token), "Grandchild", "read");
    const unrelated = await makeKey(fixture.workspace, "Unrelated", "read");
    const otherChild = await makeKey(parentContext, "Other child", "read");

    await revokeApiKey(fixture.workspace, child.apiKey.id);
    assert.equal(await statusOf(child.apiKey.id), "revoked");
    assert.equal(
      await statusOf(grandchild.apiKey.id),
      "revoked",
      "the grandchild goes with its parent",
    );
    assert.equal(await statusOf(parent.apiKey.id), "active", "the issuer stays");
    assert.equal(await statusOf(otherChild.apiKey.id), "active", "and so does its other child");
    const grandchildIssuance = await issuanceOf(grandchild.apiKey.id);
    assert.ok(grandchildIssuance?.revokedAt);
    assert.deepEqual(grandchildIssuance.updatedAt, grandchildIssuance.revokedAt);
    const grandchildKey = await db.query.apiKeys.findFirst({ where: { id: grandchild.apiKey.id } });
    assert.deepEqual(
      grandchildKey?.updatedAt,
      grandchildIssuance.revokedAt,
      "better-auth's row says when it was disabled",
    );

    const revoked = await revokeApiKey(fixture.workspace, parent.apiKey.id);
    assert.equal(revoked.status, "revoked");
    assert.deepEqual(
      await issuanceOf(grandchild.apiKey.id),
      grandchildIssuance,
      "revoking it again changes nothing",
    );
    assert.equal(await statusOf(otherChild.apiKey.id), "revoked");
    assert.equal(await statusOf(unrelated.apiKey.id), "active", "an unrelated key stays");

    await runInOrder(
      [parent.token, child.token, grandchild.token, otherChild.token],
      async (token) => {
        assert.deepEqual(await authenticateApiKey(token), {
          message: "This API key has been revoked.",
          ok: false,
        });
      },
    );

    const stillValid = await authenticateApiKey(unrelated.token);
    assert.equal(stillValid.ok, true);
  });

  test("a key revoked or expired since its call was let in makes no key", async () => {
    const revoked = await makeKey(fixture.workspace, "Revoked issuer", "write");
    const asRevoked = await keyContext(revoked.token);
    await revokeApiKey(fixture.workspace, revoked.apiKey.id);
    await assert.rejects(makeKey(asRevoked, "Late child", "read"), {
      code: "FORBIDDEN",
      message: "This key can't make keys: it was revoked.",
    });

    const lapsed = await makeKey(fixture.workspace, "Lapsed issuer", "write");
    const asLapsed = await keyContext(lapsed.token);
    await keptFromExpirySweeps(lapsed.apiKey.id, async () => {
      await lapse(lapsed.apiKey.id);
      await assert.rejects(makeKey(asLapsed, "Late child", "read"), {
        code: "FORBIDDEN",
        message: "This key can't make keys: it has expired.",
      });
    });
  });

  test("a revoke waits for a key being stored through the one it revokes, then revokes it too", async () => {
    const parent = await makeKey(fixture.workspace, "Racing issuer", "write");

    const child = await createWorkspaceApiKey({
      name: "Racing child",
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });

    const { revoking } = await db.transaction(async (tx) => {
      await tx.insert(apiKeyIssuances).values({
        apiKeyId: child.id,
        createdByUserId: fixture.userId,
        createdByMemberId: fixture.memberId,
        issuedByApiKeyId: parent.apiKey.id,
        scope: "read",
        workspaceId: fixture.workspaceId,
      });
      const revoke = revokeApiKey(fixture.workspace, parent.apiKey.id);
      await waiterOn(await backendOf(tx));

      return { revoking: revoke };
    });

    await revoking;
    assert.equal(await statusOf(child.id), "revoked");
  });

  test("a key has one issuer at most: a key or a connected app, never both", async () => {
    await assert.rejects(
      db.insert(apiKeyIssuances).values({
        apiKeyId: randomUUID(),
        createdByUserId: fixture.userId,
        createdByMemberId: fixture.memberId,
        issuedByConnectedAppId: randomUUID(),
        issuedByApiKeyId: randomUUID(),
        scope: "read",
        workspaceId: fixture.workspaceId,
      }),
      violatesCheck(checkNameOf(apiKeyIssuances, "one_issuer")),
    );
  });

  test("an expired key is refused, and leaves the list once presented", async () => {
    const { apiKey, token } = await makeKey(fixture.workspace, "Lapsing", "read");
    await keptFromExpirySweeps(apiKey.id, async () => {
      await lapse(apiKey.id);
      assert.equal(await statusOf(apiKey.id), "expired");
      assert.deepEqual(await authenticateApiKey(token), {
        message: "This API key has expired.",
        ok: false,
      });
    });
    await until(async () => (await statusOf(apiKey.id)) === undefined, "the plugin deletes it");
  });

  test("keys of another workspace are invisible", async () => {
    const other = await createTestWorkspace("Other");

    try {
      const { apiKey } = await createApiKey(other.workspace, {
        name: "Theirs",
        scope: "read",
      });

      const mine = await listApiKeys(fixture.workspace);
      assert.ok(!mine.some((key) => key.id === apiKey.id));
      await assert.rejects(revokeApiKey(fixture.workspace, apiKey.id), { code: "NOT_FOUND" });
    } finally {
      await other.remove();
    }
  });
});

describe("the active-key limit", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Key Hoarder");
  });

  after(async () => {
    await fixture.remove();
  });

  const insertKeys = async (count: number, name: string) => {
    const keys = await Promise.all(
      Array.from({ length: count }, async () => await insertTestKey(fixture, "read", { name })),
    );

    return keys.map(({ id }) => id);
  };

  test("only active keys count, and a name finds the active one", async () => {
    const fillers = await insertKeys(49, "Filler");
    const zapier = await makeKey(fixture.workspace, "zapier", "read");
    await assert.rejects(makeKey(fixture.workspace, "One more", "read"), {
      code: "BAD_REQUEST",
      message: "A workspace can have at most 50 active API keys. Revoke one first.",
    });

    const [lapsed] = fillers;
    assert.ok(lapsed !== undefined && lapsed !== "");
    await lapse(lapsed);
    const freed = await makeKey(fixture.workspace, "Zapier", "read");
    assert.equal(freed.apiKey.status, "active", "an expired key doesn't block a new one");

    await assert.rejects(revokeApiKey(fixture.workspace, "ZAPIER"), { code: "BAD_REQUEST" });
    const first = await revokeApiKey(fixture.workspace, zapier.apiKey.id);
    assert.equal(first.status, "revoked");
    const byName = await revokeApiKey(fixture.workspace, "ZAPIER");
    assert.equal(byName.id, freed.apiKey.id, "the active key wins its name");

    const [unchanged] = fillers.slice(1);
    assert.ok(unchanged !== undefined && unchanged !== "");

    const revoked = await keptFromExpirySweeps(unchanged, async () => {
      await lapse(unchanged);

      return await revokeApiKey(fixture.workspace, unchanged);
    });

    assert.equal(revoked.status, "expired", "revoking an expired key changes nothing");
  });
});

after(async () => {
  await closeTestPools();
});
