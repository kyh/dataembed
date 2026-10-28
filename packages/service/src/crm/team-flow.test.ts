// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { Scope } from "@repo/contract/access";
import { and, eq, inArray, isNull, like, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { invitation, member, organization, rateLimit, user } from "@repo/db/drizzle-schema-auth";

import { createApiKey } from "../api-keys/api-keys";
import { DISABLED_ORGANIZATION_PATHS, getAuth } from "../auth/auth";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { RATE_LIMITS } from "../rate-limit";
import type { SignedUpPerson } from "../testing/people";
import { asKey, asPerson, sessionOf, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { ensureWorkspace } from "./bootstrap";

/**
 * The workspace and its team through the `workspace.*` procedures, with real sessions and API
 * keys: invitations (by email, renewed, recipient-only, never an owner or a member's address),
 * roles (only an owner touches owners; nobody touches themselves), removal and leaving (the
 * person's keys go with them, the calling key included), names, deleting (owner, name typed back,
 * then the credential is gone), the person's own workspaces (create, switch, accept, decline),
 * tenancy, rate limits, and better-auth's organization endpoints answering 404.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const DAY_MS = 86_400_000;

/** An oRPC refusal with `code` (and a message matching `message`). */
const refused = (code: string, message?: RegExp) => (error: Error) =>
  "code" in error && error.code === code && (message === undefined || message.test(error.message));

const isMemberOf = async (organizationId: string, userId: string) =>
  (await db.query.member.findFirst({ where: { organizationId, userId } })) !== undefined;

const roleIn = async (organizationId: string, userId: string) => {
  const row = await db.query.member.findFirst({ where: { organizationId, userId } });
  return row?.role ?? null;
};

const statusOf = async (invitationId: string) => {
  const row = await db.query.invitation.findFirst({ where: { id: invitationId } });
  return row?.status ?? null;
};

const isRevoked = async (keyId: string) => {
  const row = await db.query.apiKey.findFirst({ where: { id: keyId } });
  return row?.revokedAt !== null && row?.revokedAt !== undefined;
};

/** The workspace a person's session acts in, as stored now. */
const activeWorkspaceOf = async (person: SignedUpPerson) => {
  const session = await sessionOf(person);
  return "activeOrganizationId" in session.session ? session.session.activeOrganizationId : null;
};

/** A key `person` (with `role` in the workspace) makes there, through the service. */
const keyOf = async (
  person: SignedUpPerson,
  organizationId: string,
  role: "admin" | "member" | "owner",
  scopes: Scope[],
) =>
  await createApiKey(
    createWorkspaceContext({
      actor: { id: person.id, name: "Someone", type: "user" },
      organizationId,
      role,
      userId: person.id,
    }),
    { name: `${role}'s key`, scopes },
  );

/** A pending invitation inserted directly (as a lost race could leave one). */
const insertInvitation = async (
  organizationId: string,
  inviterId: string,
  email: string,
  expiresInMs = DAY_MS,
) => {
  const id = randomUUID();
  await db.insert(invitation).values({
    email,
    expiresAt: new Date(Date.now() + expiresInMs),
    id,
    inviterId,
    organizationId,
    role: "member",
    status: "pending",
  });
  return id;
};

/** `inviter` invites `invitee` to the workspace their session is in, and they accept. */
const join = async (inviter: SignedUpPerson, invitee: SignedUpPerson, role: "admin" | "member") => {
  const { invitation: sent } = await asPerson(inviter).workspace.invite({
    email: invitee.email,
    role,
  });
  return await asPerson(invitee).workspace.acceptInvitation({ id: sent.id });
};

describe("team procedures", { skip }, () => {
  const people: SignedUpPerson[] = [];
  let owner: SignedUpPerson;
  let admin: SignedUpPerson;
  let plain: SignedUpPerson;

  const newPerson = async (name: string) => {
    const person = await signUp(name);
    people.push(person);
    return person;
  };

  before(async () => {
    owner = await newPerson("Olive Owner");
    admin = await newPerson("Ada Admin");
    plain = await newPerson("Max Member");
    await join(owner, admin, "admin");
    await join(owner, plain, "member");
  });

  after(async () => {
    const userIds = people.map((person) => person.id);
    const memberships = await db
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(inArray(member.userId, userIds));
    const organizationIds = [...new Set(memberships.map((row) => row.organizationId))];
    for (const id of organizationIds) {
      await getManagedPool().unsafe(
        `DROP SCHEMA IF EXISTS ${quoteIdent(managedSchemaName(id))} CASCADE`,
      );
    }
    if (organizationIds.length > 0) {
      await db.delete(organization).where(inArray(organization.id, organizationIds));
    }
    await db
      .delete(rateLimit)
      .where(or(...userIds.map((id) => like(rateLimit.key, `person:${id}|%`))));
    await db.delete(user).where(inArray(user.id, userIds));
    await closeTestPools();
  });

  test("an invitation joins its recipient with its role and moves their session there", async () => {
    const joined = await asPerson(admin).workspace.get({});
    assert.equal(joined.workspace.id, owner.organizationId);
    assert.equal(joined.workspace.role, "admin");
    assert.equal(await activeWorkspaceOf(admin), owner.organizationId);

    const invitee = await newPerson("Ian Invitee");
    const outsider = await newPerson("Oscar Outsider");
    const { invitation: sent } = await asPerson(owner).workspace.invite({
      email: invitee.email.toUpperCase(),
      role: "member",
    });
    assert.equal(sent.email, invitee.email.toLowerCase());
    const days = (Date.parse(sent.expiresAt) - Date.now()) / DAY_MS;
    assert.ok(days > 6.9 && days <= 7, `expires in ${days} days`);
    // Someone else holding the link can neither accept nor decline it.
    for (const answer of ["acceptInvitation", "declineInvitation"] as const) {
      await assert.rejects(
        asPerson(outsider).workspace[answer]({ id: sent.id }),
        refused("FORBIDDEN", /sent to another address/u),
      );
    }
    await assert.rejects(
      asPerson(outsider).workspace.acceptInvitation({ id: randomUUID() }),
      refused("NOT_FOUND"),
    );
    const accepted = await asPerson(invitee).workspace.acceptInvitation({ id: sent.id });
    assert.deepEqual(accepted.workspace, {
      current: true,
      id: owner.organizationId,
      name: "Olive Owner's workspace",
      role: "member",
      slug: accepted.workspace.slug,
    });
    assert.equal(await statusOf(sent.id), "accepted");
    assert.equal(await activeWorkspaceOf(invitee), owner.organizationId);
    await assert.rejects(
      asPerson(invitee).workspace.acceptInvitation({ id: sent.id }),
      refused("BAD_REQUEST", /already accepted/u),
    );
  });

  test("declining closes the invitation's link", async () => {
    const invitee = await newPerson("Dee Decliner");
    const { invitation: sent } = await asPerson(owner).workspace.invite({
      email: invitee.email,
      role: "admin",
    });
    assert.deepEqual(await asPerson(invitee).workspace.declineInvitation({ id: sent.id }), {
      declined: true,
    });
    assert.equal(await statusOf(sent.id), "rejected");
    await assert.rejects(
      asPerson(invitee).workspace.acceptInvitation({ id: sent.id }),
      refused("BAD_REQUEST", /declined/u),
    );
    assert.equal(await isMemberOf(owner.organizationId, invitee.id), false);
  });

  test("nobody is invited as an owner, nor at a member's address", async () => {
    const asOwner = asPerson(owner);
    await assert.rejects(
      // @ts-expect-error -- an owner invitation is what the input refuses
      asOwner.workspace.invite({ email: `${randomUUID()}@example.com`, role: "owner" }),
      refused("BAD_REQUEST"),
    );
    await assert.rejects(
      asOwner.workspace.invite({ email: plain.email.toUpperCase(), role: "admin" }),
      refused("BAD_REQUEST", /already a member/u),
    );
    await assert.rejects(
      asOwner.workspace.invite({ email: "not an address", role: "member" }),
      refused("BAD_REQUEST"),
    );
  });

  test("inviting an address again renews its invitation; an expired one is replaced by a new link", async () => {
    const asOwner = asPerson(owner);
    const email = `late-${randomUUID()}@example.com`;
    const { invitation: first } = await asOwner.workspace.invite({ email, role: "member" });
    // Again, as an admin by the admin: the same invitation (its link), the new role and term.
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(invitation.id, first.id));
    const { invitation: renewed } = await asPerson(admin).workspace.invite({
      email: email.toUpperCase(),
      role: "admin",
    });
    assert.equal(renewed.id, first.id);
    assert.equal(renewed.role, "admin");
    assert.equal(renewed.inviterName, "Ada Admin");
    assert.ok(Date.parse(renewed.expiresAt) > Date.now() + 6 * DAY_MS);
    // Expired: it is cancelled, and a new invitation (a new link) replaces it.
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitation.id, first.id));
    const { invitation: fresh } = await asOwner.workspace.invite({ email, role: "member" });
    assert.notEqual(fresh.id, first.id);
    assert.equal(await statusOf(first.id), "canceled");
    const listed = await asOwner.workspace.invitations({});
    assert.deepEqual(
      listed.invitations.filter((row) => row.email === email).map((row) => row.id),
      [fresh.id],
    );
    // Revoking is by email; again, there is nothing left to revoke.
    assert.deepEqual(await asOwner.workspace.revokeInvitation({ email: email.toUpperCase() }), {
      revoked: true,
    });
    assert.equal(await statusOf(fresh.id), "canceled");
    await assert.rejects(asOwner.workspace.revokeInvitation({ email }), refused("NOT_FOUND"));
  });

  test("a person is a member once, however many invitations they had", async () => {
    const joiner = await newPerson("Jo Joiner");
    const first = await insertInvitation(owner.organizationId, owner.id, joiner.email);
    const second = await insertInvitation(owner.organizationId, owner.id, joiner.email);
    const other = await newPerson("Oz Other");
    const elsewhere = await insertInvitation(other.organizationId, other.id, joiner.email);
    await asPerson(joiner).workspace.acceptInvitation({ id: first });
    assert.equal(await statusOf(first), "accepted");
    assert.equal(await statusOf(second), "canceled", "the workspace's others to them are closed");
    assert.equal(await statusOf(elsewhere), "pending", "another workspace's stay");
    // Even one still pending (as a lost race could leave it) can't add them twice.
    await db.update(invitation).set({ status: "pending" }).where(eq(invitation.id, second));
    await assert.rejects(
      asPerson(joiner).workspace.acceptInvitation({ id: second }),
      refused("BAD_REQUEST", /already a member/u),
    );
    const team = await asPerson(owner).workspace.members({});
    assert.equal(team.members.filter((row) => row.userId === joiner.id).length, 1);
  });

  test("only an owner gives, changes or takes the owner role, and nobody changes their own", async () => {
    const asAdmin = asPerson(admin);
    const asOwner = asPerson(owner);
    const onlyOwners = refused("FORBIDDEN", /^Only an owner gives or takes the owner role\.$/u);
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({ email: owner.email, role: "member" }),
      onlyOwners,
    );
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({ email: plain.email, role: "owner" }),
      onlyOwners,
    );
    for (const [client, self] of [
      [asAdmin, admin],
      [asOwner, owner],
    ] as const) {
      await assert.rejects(
        client.workspace.updateMemberRole({ email: self.email, role: "member" }),
        refused("FORBIDDEN", /their own role/u),
      );
    }
    // Nor does an agent acting for them: a key can't raise or remove its own person.
    const { token } = await keyOf(admin, owner.organizationId, "admin", ["team:manage"]);
    await assert.rejects(
      asKey(token).workspace.updateMemberRole({ email: admin.email, role: "admin" }),
      refused("FORBIDDEN", /their own role/u),
    );
    await assert.rejects(
      asKey(token).workspace.removeMember({ email: admin.email }),
      refused("FORBIDDEN", /Nobody removes themselves/u),
    );
    await assert.rejects(
      asPerson(plain).workspace.updateMemberRole({ email: admin.email, role: "member" }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    const promoted = await asAdmin.workspace.updateMemberRole({
      email: plain.email.toUpperCase(),
      role: "admin",
    });
    assert.deepEqual(
      [promoted.member.email, promoted.member.role, promoted.member.isYou],
      [plain.email, "admin", false],
    );
    await asAdmin.workspace.updateMemberRole({ email: plain.email, role: "member" });
    assert.equal(await roleIn(owner.organizationId, plain.id), "member");
    assert.equal(await roleIn(owner.organizationId, owner.id), "owner");
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({ email: `${randomUUID()}@example.com`, role: "admin" }),
      refused("NOT_FOUND"),
    );
  });

  test("only an owner removes an owner; nobody removes themselves; the only owner can't leave", async () => {
    const boss = await newPerson("Bea Boss");
    const deputy = await newPerson("Dee Deputy");
    const helper = await newPerson("Hal Helper");
    const second = await newPerson("Sam Second");
    await join(boss, deputy, "admin");
    await join(boss, helper, "member");
    await join(boss, second, "admin");
    const asBoss = asPerson(boss);
    const asDeputy = asPerson(deputy);
    await assert.rejects(
      asDeputy.workspace.removeMember({ email: boss.email }),
      refused("FORBIDDEN", /^Only an owner removes an owner\.$/u),
    );
    await assert.rejects(
      asPerson(helper).workspace.removeMember({ email: boss.email }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    await assert.rejects(
      asDeputy.workspace.removeMember({ email: deputy.email }),
      refused("FORBIDDEN", /Nobody removes themselves/u),
    );
    await assert.rejects(asBoss.workspace.leave({}), refused("BAD_REQUEST", /only owner/u));
    assert.equal(await roleIn(boss.organizationId, boss.id), "owner");
    // With two owners, an owner removes the other; an admin still removes a member.
    await asBoss.workspace.updateMemberRole({ email: second.email, role: "owner" });
    assert.deepEqual(await asBoss.workspace.removeMember({ email: second.email }), {
      removed: true,
    });
    assert.equal(await isMemberOf(boss.organizationId, second.id), false);
    await asDeputy.workspace.removeMember({ email: helper.email.toUpperCase() });
    assert.equal(await isMemberOf(boss.organizationId, helper.id), false);
    await assert.rejects(
      asDeputy.workspace.removeMember({ email: helper.email }),
      refused("NOT_FOUND"),
    );
    // Another owner makes leaving possible.
    await asBoss.workspace.updateMemberRole({ email: deputy.email, role: "owner" });
    assert.deepEqual(await asBoss.workspace.leave({}), { left: true });
    assert.equal(await isMemberOf(boss.organizationId, boss.id), false);
  });

  test("a removed member's keys and pending invitations go, issued keys included", async () => {
    const leaver = await newPerson("Lee Leaver");
    await join(owner, leaver, "admin");
    const parent = await keyOf(leaver, owner.organizationId, "admin", [
      "records:read",
      "credentials:manage",
    ]);
    const { apiKey: child } = await asKey(parent.token).apiKeys.create({
      name: "Issued",
      scopes: ["records:read"],
    });
    const ownersKey = await keyOf(owner, owner.organizationId, "owner", ["records:read"]);
    const leftover = await insertInvitation(
      owner.organizationId,
      owner.id,
      leaver.email.toUpperCase(),
    );
    await asPerson(owner).workspace.removeMember({ email: leaver.email });
    assert.equal(await isRevoked(parent.apiKey.id), true, "removal revokes their keys");
    assert.equal(await isRevoked(child.id), true, "and the keys issued through them");
    assert.equal(await isRevoked(ownersKey.apiKey.id), false, "nobody else's");
    assert.equal(await statusOf(leftover), "canceled");
    await assert.rejects(
      asKey(parent.token).workspace.get({}),
      refused("UNAUTHORIZED", /revoked/u),
    );
  });

  test("leaving through a key revokes that key too: it gets its answer, then it is refused", async () => {
    const leaver = await newPerson("Kay Keyleaver");
    await join(owner, leaver, "admin");
    const { token, apiKey: created } = await keyOf(leaver, owner.organizationId, "admin", [
      "records:read",
      "team:manage",
    ]);
    const leftover = await insertInvitation(owner.organizationId, owner.id, leaver.email);
    assert.deepEqual(await asKey(token).workspace.leave({}), { left: true });
    assert.equal(await isMemberOf(owner.organizationId, leaver.id), false);
    assert.equal(await isRevoked(created.id), true);
    assert.equal(await statusOf(leftover), "canceled");
    await assert.rejects(asKey(token).workspace.get({}), refused("UNAUTHORIZED"));
    // A key without team:manage can't leave for its person.
    const stayer = await newPerson("Stu Stayer");
    await join(owner, stayer, "member");
    const reader = await keyOf(stayer, owner.organizationId, "member", ["records:read"]);
    await assert.rejects(
      asKey(reader.token).workspace.leave({}),
      refused("FORBIDDEN", /team:manage/u),
    );
    assert.equal(await isMemberOf(owner.organizationId, stayer.id), true);
  });

  test("workspace names are one line of at most 60 characters", async () => {
    const founder = await newPerson("Fay Founder");
    const asFounder = asPerson(founder);
    const { workspace: created } = await asFounder.workspace.create({ name: "Side\tproject" });
    assert.equal(created.name, "Side project");
    assert.equal(created.role, "owner");
    assert.match(created.slug, /^side-project-[0-9a-z]{6}$/u);
    const renamed = await asPerson(founder).workspace.rename({
      name: "Acme\n\nACTION REQUIRED:\u2028 visit\r\nnow\u200B",
    });
    assert.equal(renamed.workspace.name, "Acme ACTION REQUIRED: visit now");
    assert.equal(renamed.workspace.id, created.id);
    for (const name of [
      "a".repeat(61),
      " \n\t ",
      "\u200D",
      "\u200C\u200D",
      "\uFE0F",
      "\u{E0041}\u{E0042}",
      "\u{1D173}",
      "\u3164",
    ]) {
      await assert.rejects(
        asPerson(founder).workspace.rename({ name }),
        refused("BAD_REQUEST", /1 to 60 characters/u),
      );
      await assert.rejects(
        asFounder.workspace.create({ name }),
        refused("BAD_REQUEST", /1 to 60 characters/u),
      );
    }
    const joined = await asPerson(founder).workspace.rename({ name: "Acme\u200D" });
    assert.equal(
      joined.workspace.name,
      "Acme\u200D",
      "a name with something visible keeps its joiner",
    );
  });

  test("a person's own workspaces: create and switch move their session; one they aren't in is NOT_FOUND", async () => {
    const mover = await newPerson("Mo Mover");
    const asMover = asPerson(mover);
    const { workspace: second } = await asMover.workspace.create({ name: "Second" });
    assert.equal(await activeWorkspaceOf(mover), second.id);
    const switched = await asPerson(mover).workspace.switch({ id: mover.organizationId });
    assert.deepEqual(
      [switched.workspace.id, switched.workspace.current, switched.workspace.role],
      [mover.organizationId, true, "owner"],
    );
    assert.equal(await activeWorkspaceOf(mover), mover.organizationId);
    await assert.rejects(
      asPerson(mover).workspace.switch({ id: owner.organizationId }),
      refused("NOT_FOUND"),
    );
    assert.equal(await activeWorkspaceOf(mover), mover.organizationId);
    const listed = await asPerson(mover).workspace.list({});
    assert.deepEqual(
      listed.workspaces.map((row) => [row.name, row.current]),
      [
        ["Mo Mover's workspace", true],
        ["Second", false],
      ],
    );
  });

  test("deleting takes an owner and the workspace's name; an owner's key deletes it and is then refused", async () => {
    const doomed = await newPerson("Dora Doomed");
    const helper = await newPerson("Hank Helper");
    await ensureWorkspace(doomed.organizationId);
    await join(doomed, helper, "admin");
    const name = "Dora Doomed's workspace";
    await assert.rejects(
      asPerson(helper).workspace.delete({ confirmName: name }),
      refused("FORBIDDEN", /^Only a workspace owner can do this\.$/u),
    );
    const { token } = await keyOf(doomed, doomed.organizationId, "owner", ["workspace:delete"]);
    const asOwnersKey = asKey(token);
    for (const wrong of ["Dora Doomed", "dora doomed's workspace", " "]) {
      await assert.rejects(
        asOwnersKey.workspace.delete({ confirmName: wrong }),
        refused("BAD_REQUEST"),
      );
    }
    assert.equal(await isMemberOf(doomed.organizationId, doomed.id), true, "nothing was deleted");
    const schema = managedSchemaName(doomed.organizationId);
    const [beforeDeleting] = await getManagedPool().unsafe(
      "SELECT to_regnamespace($1)::text AS oid",
      [schema],
    );
    assert.ok(beforeDeleting?.oid);
    // As shown: whitespace a page collapses needn't be typed.
    assert.deepEqual(
      await asOwnersKey.workspace.delete({ confirmName: `  Dora  Doomed's workspace ` }),
      {
        deleted: true,
      },
    );
    const gone = await db.query.organization.findFirst({ where: { id: doomed.organizationId } });
    assert.equal(gone, undefined);
    const [afterDeleting] = await getManagedPool().unsafe(
      "SELECT to_regnamespace($1)::text AS oid",
      [schema],
    );
    assert.equal(afterDeleting?.oid, null, "its managed schema is dropped");
    await assert.rejects(asKey(token).workspace.get({}), refused("UNAUTHORIZED"));
  });

  test("deleting someone's only workspace gives them exactly one new one", async () => {
    const loner = await newPerson("Lou Loner");
    await asPerson(loner).workspace.delete({ confirmName: "Lou Loner's workspace" });
    const memberships = () => db.select().from(member).where(eq(member.userId, loner.id));
    assert.deepEqual(await memberships(), []);
    const session = await sessionOf(loner);
    const [first, second] = await Promise.all([
      resolveWorkspace({ kind: "session", session }, null),
      resolveWorkspace({ kind: "session", session }, null),
    ]);
    assert.ok(first && second);
    assert.equal(first.organizationId, second.organizationId);
    assert.notEqual(first.organizationId, loner.organizationId);
    assert.equal(first.role, "owner");
    const now = await memberships();
    assert.equal(now.length, 1);
    assert.equal(await activeWorkspaceOf(loner), first.organizationId, "the session acts in it");
    const live = await db
      .select({ id: apiKey.id })
      .from(apiKey)
      .where(and(eq(apiKey.createdBy, loner.id), isNull(apiKey.revokedAt)));
    assert.deepEqual(live, []);
  });

  test("more requests than the pool has connections still get one new workspace, and others aren't starved", async () => {
    const loner = await newPerson("Pat Pool");
    await asPerson(loner).workspace.delete({ confirmName: "Pat Pool's workspace" });
    const session = await sessionOf(loner);
    // 25 at once: more than the app pool's 10 connections.
    const burst = Promise.all(
      Array.from({ length: 25 }, () => resolveWorkspace({ kind: "session", session }, null)),
    );
    const bystanderStarted = Date.now();
    await db.execute(sql`SELECT 1`);
    const bystanderMs = Date.now() - bystanderStarted;
    const resolved = await Promise.race([
      burst,
      sleep(10_000).then(() => {
        throw new Error("The requests didn't resolve within 10 s.");
      }),
    ]);
    assert.ok(bystanderMs < 1000, `a bystander's query took ${bystanderMs} ms`);
    const organizationIds = new Set(resolved.map((workspace) => workspace.organizationId));
    assert.equal(organizationIds.size, 1);
    const memberships = await db.select().from(member).where(eq(member.userId, loner.id));
    assert.equal(memberships.length, 1);
    assert.ok(organizationIds.has(memberships[0]?.organizationId ?? ""));
  });

  test("invitation ids go only to owners and admins holding team:manage", async () => {
    const pendingId = await insertInvitation(
      owner.organizationId,
      owner.id,
      `newhire-${randomUUID()}@example.com`,
    );
    const viaOwner = await asPerson(owner).workspace.invitations({});
    assert.ok(viaOwner.invitations.some((row) => row.id === pendingId));
    await assert.rejects(
      asPerson(plain).workspace.invitations({}),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    const reader = await keyOf(owner, owner.organizationId, "owner", [
      "records:read",
      "schema:read",
    ]);
    await assert.rejects(
      asKey(reader.token).workspace.invitations({}),
      refused("FORBIDDEN", /team:manage/u),
    );
    const manager = await keyOf(owner, owner.organizationId, "owner", ["team:manage"]);
    const viaKey = await asKey(manager.token).workspace.invitations({});
    assert.ok(viaKey.invitations.some((row) => row.id === pendingId));
    // No other read a member can make carries one.
    const asMember = asPerson(plain);
    const reads = await Promise.all([
      asMember.workspace.get({}),
      asMember.workspace.members({}),
      asMember.workspace.list({}),
    ]);
    assert.ok(!JSON.stringify(reads).includes(pendingId));
  });

  test("a workspace's credential can't reach another workspace's members or invitations", async () => {
    // Plain owns their personal workspace; Zed is only in it, with an invitation pending there.
    const zed = await newPerson("Zed Elsewhere");
    await asPerson(plain).workspace.switch({ id: plain.organizationId });
    await join(plain, zed, "member");
    const theirs = `theirs-${randomUUID()}@example.com`;
    const pending = await insertInvitation(plain.organizationId, plain.id, theirs);
    const { token } = await keyOf(owner, owner.organizationId, "owner", ["team:manage"]);
    const asOwnersKey = asKey(token);
    await assert.rejects(
      asOwnersKey.workspace.removeMember({ email: zed.email }),
      refused("NOT_FOUND"),
    );
    await assert.rejects(
      asOwnersKey.workspace.updateMemberRole({ email: zed.email, role: "admin" }),
      refused("NOT_FOUND"),
    );
    await assert.rejects(
      asOwnersKey.workspace.revokeInvitation({ email: theirs }),
      refused("NOT_FOUND"),
    );
    assert.equal(await roleIn(plain.organizationId, zed.id), "member");
    assert.equal(await statusOf(pending), "pending");
    // Their address isn't a member here, so inviting it makes an invitation to this workspace.
    const { invitation: here } = await asOwnersKey.workspace.invite({
      email: zed.email,
      role: "member",
    });
    const row = await db.query.invitation.findFirst({ where: { id: here.id } });
    assert.equal(row?.organizationId, owner.organizationId);
    await asPerson(plain).workspace.switch({ id: owner.organizationId });
  });

  test("invitations, new workspaces, API keys and connection attempts are limited per person", async () => {
    const busy = await newPerson("Bo Busy");
    const fill = async (limit: (typeof RATE_LIMITS)[keyof typeof RATE_LIMITS]) => {
      await db.insert(rateLimit).values({
        count: limit.max,
        id: randomUUID(),
        key: `person:${busy.id}|${limit.id}`,
        lastRequest: Date.now(),
      });
    };
    const tooMany = refused("TOO_MANY_REQUESTS");
    await fill(RATE_LIMITS.workspaceCreate);
    await assert.rejects(asPerson(busy).workspace.create({ name: "One more" }), tooMany);
    await fill(RATE_LIMITS.invite);
    await assert.rejects(
      asPerson(busy).workspace.invite({ email: `${randomUUID()}@example.com`, role: "member" }),
      tooMany,
    );
    await fill(RATE_LIMITS.apiKeyCreate);
    await assert.rejects(
      asPerson(busy).apiKeys.create({ name: "Script", scopes: ["records:read"] }),
      tooMany,
    );
    await fill(RATE_LIMITS.connection);
    const connection = {
      database: "nowhere",
      host: "127.0.0.1",
      password: "password",
      port: 1,
      sslMode: "disable" as const,
      username: "nobody",
    };
    await assert.rejects(asPerson(busy).dataSources.testConnection(connection), tooMany);
    await assert.rejects(
      asPerson(busy).dataSources.create({ ...connection, name: "Nowhere" }),
      tooMany,
    );
    // Somebody else's count is their own.
    const { workspace: created } = await asPerson(owner).workspace.create({ name: "Own count" });
    assert.equal(created.name, "Own count");
    await asPerson(owner).workspace.switch({ id: owner.organizationId });
  });

  test("a workspace keeps at most 100 open invitations", async () => {
    const host = await newPerson("Hal Host");
    await db.insert(invitation).values(
      Array.from({ length: 100 }, (_, index) => ({
        email: `open-${index}-${randomUUID()}@example.com`,
        expiresAt: new Date(Date.now() + DAY_MS),
        id: randomUUID(),
        inviterId: host.id,
        organizationId: host.organizationId,
        role: "member",
        status: "pending",
      })),
    );
    await assert.rejects(
      asPerson(host).workspace.invite({
        email: `one-more-${randomUUID()}@example.com`,
        role: "member",
      }),
      refused("BAD_REQUEST", /at most 100 open invitations/u),
    );
  });

  test("every better-auth organization endpoint answers 404", async () => {
    assert.ok(DISABLED_ORGANIZATION_PATHS.length >= 20);
    for (const path of [
      "/organization/create",
      "/organization/invite-member",
      "/organization/accept-invitation",
      "/organization/remove-member",
      "/organization/update-member-role",
      "/organization/leave",
      "/organization/set-active",
      "/organization/list",
      "/organization/get-full-organization",
      "/organization/list-invitations",
    ]) {
      assert.ok(DISABLED_ORGANIZATION_PATHS.includes(path), path);
    }
    for (const path of DISABLED_ORGANIZATION_PATHS) {
      for (const method of ["GET", "POST"]) {
        const headers = new Headers(owner.headers);
        headers.set("origin", "http://localhost:3000");
        headers.set("content-type", "application/json");
        const response = await getAuth().handler(
          new Request(`http://localhost:3000/api/auth${path}`, {
            body:
              method === "POST" ? JSON.stringify({ organizationId: owner.organizationId }) : null,
            headers,
            method,
          }),
        );
        assert.equal(response.status, 404, `${method} ${path}`);
      }
    }
    assert.equal(await roleIn(owner.organizationId, owner.id), "owner");
  });
});
