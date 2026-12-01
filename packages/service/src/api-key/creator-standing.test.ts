import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { apiKeys } from "@repo/db/drizzle-schema-auth";

import { createORPCContext } from "../orpc-context.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { SignedUpPerson } from "../testing/people.ts";
import { asPerson, removePeople, signUp } from "../testing/people.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { closeTestPools, connectSalesSample } from "../testing/workspace.fixture.ts";
import { resolveWorkspace } from "../workspace/resolve-workspace.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { apiKeyPrincipalById } from "./api-key-auth.ts";
import { createApiKey, listApiKeys } from "./api-keys.ts";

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

  return { role: workspace.role, workspaceId: workspace.workspaceId };
};

describe("API keys and their creator's standing", { skip: dbSuiteSkip }, () => {
  let owner: SignedUpPerson;
  let bob: SignedUpPerson;
  let workspaceId = "";
  const people: string[] = [];

  const invite = async (role: "admin" | "member") => {
    const { invitation } = await asPerson(owner).invitations.create({
      email: bob.email,
      role,
      workspace: owner.slug,
    });

    await asPerson(bob).invitations.accept({ invitationId: invitation.id });
  };

  const bobsKey = async (name: string, scope: Scope = "admin") => {
    const bobAdmin = sessionWorkspace({ id: bob.id, name: "Bob" }, workspaceId, "admin");

    return await createApiKey(bobAdmin, { name, scope });
  };

  const listedAs = async (id: string) => {
    const owners = sessionWorkspace({ id: owner.id, name: "Owner" }, workspaceId, "owner");
    const listed = await listApiKeys(owners);
    const found = listed.find((key) => key.id === id);

    return found?.status === "dead" ? `${found.status}/${found.reason}` : found?.status;
  };

  before(async () => {
    owner = await signUp("Owner");
    bob = await signUp("Bob");
    people.push(owner.id, bob.id);
    ({ workspaceId } = owner);
    await connectSalesSample(workspaceId);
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
    const writeKey = await bobsKey("Bob's write key", "write");
    const writer = await clientOf(writeKey.token);
    await assert.rejects(writer.dataSources.sync({ dataSource: "Sales", workspace: owner.slug }), {
      code: "FORBIDDEN",
      message: "This key doesn't have the Admin scope (admin). Create a key with it.",
    });

    await asPerson(owner).members.setRole({
      email: bob.email,
      role: "member",
      workspace: owner.slug,
    });

    const key = await asKey(token, owner.slug);
    assert.equal(key.role, "member");
    const client = await clientOf(token);
    await assert.rejects(client.dataSources.sync({ dataSource: "Sales", workspace: owner.slug }), {
      code: "FORBIDDEN",
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
    const page = await client.records.list({ object: "companies", workspace: owner.slug });
    assert.ok(page.records.length > 0);
    assert.equal(await listedAs(created.id), "active", "a demotion doesn't revoke");
  });

  test("leaving revokes the keys, and coming back doesn't revive them", async () => {
    const { apiKey: created, token } = await bobsKey("Bob's leaving key");
    assert.deepEqual(await asPerson(bob).workspaces.leave({ workspace: owner.slug }), {
      left: true,
    });
    assert.equal(await listedAs(created.id), "revoked", "leaving revokes the key");
    await assert.rejects(asKey(token, owner.slug), {
      code: "UNAUTHORIZED",
      message: "This API key has been revoked.",
    });

    await db
      .update(apiKeyIssuances)
      .set({ revokedAt: null })
      .where(eq(apiKeyIssuances.apiKeyId, created.id));
    await db.update(apiKeys).set({ enabled: true }).where(eq(apiKeys.id, created.id));
    await invite("member");
    assert.equal(await listedAs(created.id), "dead/creator_left");
    const left = "This API key's creator left the workspace. Create a new key.";
    assert.deepEqual(await apiKeyPrincipalById(created.id, workspaceId), {
      message: left,
      ok: false,
    });
    await assert.rejects(asKey(token, owner.slug), { code: "UNAUTHORIZED", message: left });
    assert.equal(await listedAs(created.id), "dead/creator_left", "seeing it writes nothing");
  });
});
