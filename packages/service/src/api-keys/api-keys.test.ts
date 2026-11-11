import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { ApiKey } from "@repo/contract/ai/ai-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey as apiKeyTable } from "@repo/db/drizzle-schema";

import { dbSuiteSkip } from "../testing/db-suite";
import { backendOf, waiterOn } from "../testing/row-locks";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context";
import { authenticateApiKey, generateApiKey, hashApiKey } from "./api-key-auth";
import { createApiKey, listApiKeys, revokeApiKey } from "./api-keys";

const DAY_MS = 86_400_000;

const keyContext = async (token: string): Promise<WorkspaceContext> => {
  const auth = await authenticateApiKey(token);
  assert.ok(auth.ok, auth.ok ? "" : auth.message);
  return credentialWorkspace({ key: auth.key, kind: "api_key" });
};

const makeKey = (by: WorkspaceContext, name: string, scope: Scope, days?: number) =>
  createApiKey(by, { expiresInDays: days, name, scope });

/** An active key's expiry: any other status fails the test. */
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
    sessionWorkspace({ id: fixture.userId, name: "Key Maker" }, fixture.organizationId, role);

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

    const stored = await db.query.apiKey.findFirst({ where: { id: apiKey.id } });
    assert.equal(stored?.hash, hashApiKey(token));
    const auth = await authenticateApiKey(token);
    assert.deepEqual(auth, {
      key: {
        creatorId: fixture.userId,
        creatorRole: "owner",
        id: apiKey.id,
        name: "Claude Code",
        organizationId: fixture.organizationId,
        scope: "write",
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
    await assert.rejects(revokeApiKey(fixture.workspace, "00000000-0000-4000-8000-000000000000"), {
      code: "NOT_FOUND",
    });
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
    // A key that can't act doesn't count while a live one has the name.
    const byName = await revokeApiKey(fixture.workspace, "Zapier");
    assert.equal(byName.id, second.apiKey.id);
    assert.equal(byName.status, "revoked");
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

    const revoked = await revokeApiKey(fixture.workspace, parent.apiKey.id);
    assert.equal(revoked.status, "revoked");
    assert.equal(await statusOf(otherChild.apiKey.id), "revoked");
    assert.equal(await statusOf(unrelated.apiKey.id), "active", "an unrelated key stays");
    for (const token of [parent.token, child.token, grandchild.token, otherChild.token]) {
      assert.deepEqual(await authenticateApiKey(token), {
        message: "This API key has been revoked.",
        ok: false,
      });
    }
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
    await db
      .update(apiKeyTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiKeyTable.id, lapsed.apiKey.id));
    await assert.rejects(makeKey(asLapsed, "Late child", "read"), {
      code: "FORBIDDEN",
      message: "This key can't make keys: it has expired.",
    });
  });

  test("a revoke waits for a key being stored through the one it revokes, then revokes it too", async () => {
    const parent = await makeKey(fixture.workspace, "Racing issuer", "write");
    const generated = generateApiKey();
    const { childId, revoking } = await db.transaction(async (tx) => {
      const [child] = await tx
        .insert(apiKeyTable)
        .values({
          createdBy: fixture.userId,
          creatorMemberId: fixture.memberId,
          hash: generated.hash,
          issuedByKeyId: parent.apiKey.id,
          name: "Racing child",
          organizationId: fixture.organizationId,
          prefix: generated.prefix,
          scopes: ["read"],
        })
        .returning({ id: apiKeyTable.id });
      assert.ok(child);
      const revoke = revokeApiKey(fixture.workspace, parent.apiKey.id);
      await waiterOn(await backendOf(tx));
      return { childId: child.id, revoking: revoke };
    });
    await revoking;
    assert.equal(await statusOf(childId), "revoked");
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

describe("the live-key limit", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Key Hoarder");
  });

  after(async () => {
    await fixture.remove();
  });

  const insertKeys = async (count: number, values: { expiresAt?: Date; name: string }) => {
    const rows = Array.from({ length: count }, () => {
      const generated = generateApiKey();
      return {
        createdBy: fixture.userId,
        creatorMemberId: fixture.memberId,
        hash: generated.hash,
        organizationId: fixture.organizationId,
        prefix: generated.prefix,
        scopes: ["read"],
        ...values,
      };
    });
    const inserted = await db.insert(apiKeyTable).values(rows).returning({ id: apiKeyTable.id });
    return inserted.map(({ id }) => id);
  };

  test("only active and paused keys count, and a name finds the live one", async () => {
    const yesterday = new Date(Date.now() - DAY_MS);
    const [expired] = await insertKeys(50, { expiresAt: yesterday, name: "Zapier" });
    const extra = await makeKey(fixture.workspace, "zapier", "read");
    assert.equal(extra.apiKey.status, "active", "50 expired keys don't block a new one");

    await insertKeys(49, { name: "Filler" });
    await assert.rejects(makeKey(fixture.workspace, "One more", "read"), {
      code: "BAD_REQUEST",
      message: "A workspace can have at most 50 active or paused API keys. Revoke one first.",
    });

    const byName = await revokeApiKey(fixture.workspace, "ZAPIER");
    assert.equal(byName.id, extra.apiKey.id, "the live key wins its name");
    assert.equal(byName.status, "revoked");
    const freed = await makeKey(fixture.workspace, "One more", "read");
    assert.equal(freed.apiKey.status, "active", "revoking one frees a slot");

    assert.ok(expired);
    const unchanged = await revokeApiKey(fixture.workspace, expired);
    assert.equal(unchanged.status, "expired", "revoking an expired key changes nothing");
    const listed = await listApiKeys(fixture.workspace);
    assert.equal(listed.find((key) => key.id === expired)?.status, "expired");
  });
});

after(() => closeTestPools());
