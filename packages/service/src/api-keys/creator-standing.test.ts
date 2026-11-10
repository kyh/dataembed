import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { createORPCContext } from "../orpc-context";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asPerson, removePeople, signUp } from "../testing/people";
import { routerClientFor } from "../testing/router-client";
import { closeTestPools } from "../testing/workspace-fixture";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { apiKeyPrincipalById } from "./api-key-auth";
import { createApiKey, listApiKeys } from "./api-keys";

const principalOf = async (token: string) => {
  const context = await createORPCContext({
    headers: new Headers({ authorization: `Bearer ${token}` }),
  });
  return context.principal;
};

const asKey = async (token: string, workspace: string) =>
  await resolveWorkspace(await principalOf(token), workspace);

const clientOf = async (token: string) => routerClientFor(await principalOf(token));

const resolved = async (token: string, slug: string) => {
  const workspace = await asKey(token, slug);
  return { organizationId: workspace.organizationId, role: workspace.role };
};

describe("API keys and their creator's standing", { skip: dbSuiteSkip }, () => {
  let owner: SignedUpPerson;
  let bob: SignedUpPerson;
  let organizationId = "";
  const people: string[] = [];

  const invite = async (role: "admin" | "member") => {
    const { invitation } = await asPerson(owner).workspace.invite({
      email: bob.email,
      role,
      workspace: owner.slug,
    });
    await asPerson(bob).workspace.acceptInvitation({ id: invitation.id });
  };

  const bobsKey = async (name: string, scope: Scope = "admin") => {
    const bobAdmin = createWorkspaceContext({
      actor: { id: bob.id, name: "Bob", type: "user" },
      organizationId,
      role: "admin",
      userId: bob.id,
    });
    return await createApiKey(bobAdmin, { name, scope });
  };

  /** As the workspace's owner lists it. */
  const listedAs = async (id: string) => {
    const owners = createWorkspaceContext({
      actor: { id: owner.id, name: "Owner", type: "user" },
      organizationId,
      role: "owner",
      userId: owner.id,
    });
    const listed = await listApiKeys(owners);
    const found = listed.find((key) => key.id === id);
    return found?.status === "dead" || found?.status === "paused"
      ? `${found.status}/${found.reason}`
      : found?.status;
  };

  before(async () => {
    owner = await signUp("Owner");
    bob = await signUp("Bob");
    people.push(owner.id, bob.id);
    ({ organizationId } = owner);
  });

  after(async () => {
    await removePeople(people);
    await closeTestPools();
  });

  test("a demoted admin's key keeps member access but loses admin power", async () => {
    await invite("admin");
    const { apiKey: created, token } = await bobsKey("Bob's schema key");
    const asAdmin = await resolved(token, owner.slug);
    assert.equal(asAdmin.role, "admin");
    // An admin's write key does no admin work, the input-dependent kind included.
    const writeKey = await bobsKey("Bob's write key", "write");
    const writer = await clientOf(writeKey.token);
    await assert.rejects(
      writer.objects.update({ isHidden: true, object: "companies", workspace: owner.slug }),
      {
        code: "FORBIDDEN",
        message: "This key doesn't have the Admin scope (admin). Create a key with it.",
      },
    );

    await asPerson(owner).workspace.updateMemberRole({
      email: bob.email,
      role: "member",
      workspace: owner.slug,
    });

    const key = await asKey(token, owner.slug);
    assert.equal(key.role, "member");
    const client = await clientOf(token);
    const askAdmin = "Only workspace owners and admins can do this. Ask an owner or admin.";
    await assert.rejects(client.dataSources.sync({ dataSource: "Sales", workspace: owner.slug }), {
      code: "FORBIDDEN",
      message: askAdmin,
    });
    await assert.rejects(
      client.attributes.delete({ attribute: "amount", object: "deals", workspace: owner.slug }),
      {
        code: "FORBIDDEN",
        message: askAdmin,
      },
    );
    await assert.rejects(
      client.objects.update({ isHidden: true, object: "companies", workspace: owner.slug }),
      {
        code: "FORBIDDEN",
        message:
          "Only workspace owners and admins can hide or show a table. Ask an owner or admin.",
      },
    );
    const page = await client.records.list({ object: "companies", workspace: owner.slug });
    assert.ok(page.rows.length > 0);
    assert.equal(await listedAs(created.id), "active", "a demotion doesn't revoke");
  });

  test("leaving revokes the keys, and coming back doesn't revive them", async () => {
    const { apiKey: created, token } = await bobsKey("Bob's leaving key");
    assert.deepEqual(await asPerson(bob).workspace.leave({ workspace: owner.slug }), {
      left: true,
    });
    assert.equal(await listedAs(created.id), "revoked", "leaving revokes the key");
    await assert.rejects(asKey(token, owner.slug), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });

    // A key leaving missed stays dead once Bob is back: a new membership. Nothing writes it.
    await db.update(apiKey).set({ revokedAt: null }).where(eq(apiKey.id, created.id));
    await invite("member");
    assert.equal(await listedAs(created.id), "dead/creator_left");
    const left = "This API key's creator left the workspace. Create a new key.";
    assert.deepEqual(await apiKeyPrincipalById(created.id, organizationId), {
      message: left,
      ok: false,
    });
    await assert.rejects(asKey(token, owner.slug), { code: "UNAUTHORIZED", message: left });
    assert.equal(await listedAs(created.id), "dead/creator_left", "seeing it writes nothing");
  });

  test("a ban pauses the creator's keys until it is lifted", async () => {
    const owners = createWorkspaceContext({
      actor: { id: owner.id, name: "Owner", type: "user" },
      organizationId,
      role: "owner",
      userId: owner.id,
    });
    const { apiKey: created, token } = await createApiKey(owners, {
      name: "Owner's reader",
      scope: "read",
    });
    const suspended = "This API key's creator is suspended.";

    await db.update(user).set({ banExpires: null, banned: true }).where(eq(user.id, owner.id));
    await assert.rejects(asKey(token, owner.slug), { code: "UNAUTHORIZED", message: suspended });
    const whileBanned = await apiKeyPrincipalById(created.id, organizationId);
    assert.equal(whileBanned.ok, false);
    assert.equal(await listedAs(created.id), "paused/creator_suspended");
    const tomorrow = new Date(Date.now() + 86_400_000);
    await db.update(user).set({ banExpires: tomorrow }).where(eq(user.id, owner.id));
    assert.equal(await listedAs(created.id), "paused/creator_suspended", "until a set end too");

    const yesterday = new Date(Date.now() - 86_400_000);
    await db.update(user).set({ banExpires: yesterday }).where(eq(user.id, owner.id));
    const afterExpiry = await resolved(token, owner.slug);
    assert.equal(afterExpiry.role, "owner", "an expired ban is over");
    assert.equal(await listedAs(created.id), "active");

    await db.update(user).set({ banExpires: null, banned: false }).where(eq(user.id, owner.id));
    const unbanned = await resolved(token, owner.slug);
    assert.equal(unbanned.organizationId, organizationId);
    const lifted = await apiKeyPrincipalById(created.id, organizationId);
    assert.equal(lifted.ok, true);
    assert.equal(await listedAs(created.id), "active", "a ban doesn't revoke");
  });

  test("a key whose stored scope names no level can't act, whoever made it", async () => {
    const owners = createWorkspaceContext({
      actor: { id: owner.id, name: "Owner", type: "user" },
      organizationId,
      role: "owner",
      userId: owner.id,
    });
    const { apiKey: created, token } = await createApiKey(owners, {
      name: "Owner's legacy key",
      scope: "read",
    });
    await db
      .update(apiKey)
      .set({ scopes: ["legacy"] })
      .where(eq(apiKey.id, created.id));
    assert.equal(await listedAs(created.id), "dead/no_scope");
    await assert.rejects(asKey(token, owner.slug), {
      code: "UNAUTHORIZED",
      message: "This key has no scope it can act with. Create a new one.",
    });
  });
});
