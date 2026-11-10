// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { and, eq, isNull, like, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { invitation, member, rateLimit } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { createApiKey } from "../api-keys/api-keys";
import { DISABLED_ORGANIZATION_PATHS, getAuth } from "../auth/auth";
import { RATE_LIMITS } from "../rate-limit";
import { answerOf, approvedRun, failureOf } from "../testing/approvals";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asKey, asPerson, removePeople, sessionOf, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { landingWorkspace } from "../workspace/resolve-workspace";
import { createWorkspaceContext } from "../workspace/workspace-context";

const DAY_MS = 86_400_000;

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

const keyOf = async (
  person: SignedUpPerson,
  organizationId: string,
  role: "admin" | "member" | "owner",
  scope: Scope,
) =>
  await createApiKey(
    createWorkspaceContext({
      actor: { id: person.id, name: "Someone", type: "user" },
      organizationId,
      role,
      userId: person.id,
    }),
    { name: `${role}'s key`, scope },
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

const join = async (inviter: SignedUpPerson, invitee: SignedUpPerson, role: "admin" | "member") => {
  const { invitation: sent } = await asPerson(inviter).workspace.invite({
    email: invitee.email,
    role,
    workspace: inviter.slug,
  });
  return await asPerson(invitee).workspace.acceptInvitation({ id: sent.id });
};

describe("team procedures", { skip: dbSuiteSkip }, () => {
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
    await db
      .delete(rateLimit)
      .where(or(...userIds.map((id) => like(rateLimit.key, `person:${id}|%`))));
    await removePeople(userIds);
    await closeTestPools();
  });

  test("an invitation joins its recipient with its role, at the workspace's own slug", async () => {
    const joined = await asPerson(admin).workspace.get({ workspace: owner.slug });
    assert.equal(joined.workspace.id, owner.organizationId);
    assert.equal(joined.workspace.role, "admin");

    const invitee = await newPerson("Ian Invitee");
    const outsider = await newPerson("Oscar Outsider");
    const { emailDelivery, invitation: sent } = await asPerson(owner).workspace.invite({
      email: invitee.email.toUpperCase(),
      role: "member",
      workspace: owner.slug,
    });
    assert.equal(sent.email, invitee.email.toLowerCase());
    // Tests have no email key: every email is logged.
    assert.equal(emailDelivery, "logged");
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
    // Before accepting, the workspace is closed to them like any other they aren't in.
    await assert.rejects(
      asPerson(invitee).workspace.get({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    const accepted = await asPerson(invitee).workspace.acceptInvitation({ id: sent.id });
    assert.deepEqual(accepted.workspace, {
      id: owner.organizationId,
      name: "Olive Owner's workspace",
      role: "member",
      slug: owner.slug,
    });
    assert.equal(await statusOf(sent.id), "accepted");
    const inside = await asPerson(invitee).workspace.get({ workspace: owner.slug });
    assert.equal(inside.workspace.role, "member");
    await assert.rejects(
      asPerson(invitee).workspace.acceptInvitation({ id: sent.id }),
      refused("CONFLICT", /already accepted/u),
    );
  });

  test("declining closes the invitation's link", async () => {
    const invitee = await newPerson("Dee Decliner");
    const { invitation: sent } = await asPerson(owner).workspace.invite({
      email: invitee.email,
      role: "admin",
      workspace: owner.slug,
    });
    assert.deepEqual(await asPerson(invitee).workspace.declineInvitation({ id: sent.id }), {
      declined: true,
    });
    assert.equal(await statusOf(sent.id), "rejected");
    await assert.rejects(
      asPerson(invitee).workspace.acceptInvitation({ id: sent.id }),
      refused("CONFLICT", /declined/u),
    );
    assert.equal(await isMemberOf(owner.organizationId, invitee.id), false);
  });

  test("nobody is invited as an owner, nor at a member's address", async () => {
    const asOwner = asPerson(owner);
    await assert.rejects(
      asOwner.workspace.invite({
        email: `${randomUUID()}@example.com`,
        // @ts-expect-error -- an owner invitation is what the input refuses
        role: "owner",
        workspace: owner.slug,
      }),
      refused("BAD_REQUEST"),
    );
    await assert.rejects(
      asOwner.workspace.invite({
        email: plain.email.toUpperCase(),
        role: "admin",
        workspace: owner.slug,
      }),
      refused("BAD_REQUEST", /already a member/u),
    );
    await assert.rejects(
      asOwner.workspace.invite({ email: "not an address", role: "member", workspace: owner.slug }),
      refused("BAD_REQUEST"),
    );
  });

  test("inviting an address again renews its invitation; an expired one is replaced by a new link", async () => {
    const asOwner = asPerson(owner);
    const email = `late-${randomUUID()}@example.com`;
    const { invitation: first } = await asOwner.workspace.invite({
      email,
      role: "member",
      workspace: owner.slug,
    });
    // Again, as an admin by the admin: the same invitation (its link), the new role and term.
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(invitation.id, first.id));
    const { invitation: renewed } = await asPerson(admin).workspace.invite({
      email: email.toUpperCase(),
      role: "admin",
      workspace: owner.slug,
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
    const { invitation: fresh } = await asOwner.workspace.invite({
      email,
      role: "member",
      workspace: owner.slug,
    });
    assert.notEqual(fresh.id, first.id);
    assert.equal(await statusOf(first.id), "canceled");
    const listed = await asOwner.workspace.invitations({ workspace: owner.slug });
    assert.deepEqual(
      listed.invitations.filter((row) => row.email === email).map((row) => row.id),
      [fresh.id],
    );
    assert.deepEqual(
      await asOwner.workspace.revokeInvitation({
        email: email.toUpperCase(),
        workspace: owner.slug,
      }),
      {
        revoked: true,
      },
    );
    assert.equal(await statusOf(fresh.id), "canceled");
    await assert.rejects(
      asOwner.workspace.revokeInvitation({ email, workspace: owner.slug }),
      refused("NOT_FOUND"),
    );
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
    const team = await asPerson(owner).workspace.members({ workspace: owner.slug });
    assert.equal(team.members.filter((row) => row.userId === joiner.id).length, 1);
  });

  test("only an owner gives, changes or takes the owner role, and nobody changes their own", async () => {
    const asAdmin = asPerson(admin);
    const asOwner = asPerson(owner);
    const onlyOwners = refused("FORBIDDEN", /^Only an owner gives or takes the owner role\.$/u);
    const adminView = await asAdmin.workspace.members({ workspace: owner.slug });
    assert.deepEqual(adminView.members.find((row) => row.userId === owner.id)?.changeRole, {
      allowed: false,
      reason: "Only an owner gives or takes the owner role.",
    });
    assert.deepEqual(
      adminView.members.find((row) => row.userId === plain.id)?.changeRole,
      { allowed: true, roles: ["admin", "member"] },
      "the picker offers what the write takes",
    );
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({
        email: owner.email,
        role: "member",
        workspace: owner.slug,
      }),
      onlyOwners,
    );
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({
        email: plain.email,
        role: "owner",
        workspace: owner.slug,
      }),
      onlyOwners,
    );
    for (const [client, self] of [
      [asAdmin, admin],
      [asOwner, owner],
    ] as const) {
      await assert.rejects(
        client.workspace.updateMemberRole({
          email: self.email,
          role: "member",
          workspace: owner.slug,
        }),
        refused("FORBIDDEN", /their own role/u),
      );
    }
    // Nor does an agent acting for them, once its change is approved: a key can't raise or remove
    // its own person.
    const { token } = await keyOf(admin, owner.organizationId, "admin", "admin");
    const raised = await approvedRun(
      asOwner,
      owner.slug,
      asKey(token).workspace.updateMemberRole({
        email: admin.email,
        role: "admin",
        workspace: owner.slug,
      }),
    );
    assert.match(failureOf(raised), /their own role/u);
    const removed = await approvedRun(
      asOwner,
      owner.slug,
      asKey(token).workspace.removeMember({ email: admin.email, workspace: owner.slug }),
    );
    assert.match(failureOf(removed), /Nobody removes themselves/u);
    await assert.rejects(
      asPerson(plain).workspace.updateMemberRole({
        email: admin.email,
        role: "member",
        workspace: owner.slug,
      }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    const promoted = await asAdmin.workspace.updateMemberRole({
      email: plain.email.toUpperCase(),
      role: "admin",
      workspace: owner.slug,
    });
    assert.deepEqual(
      [promoted.member.email, promoted.member.role, promoted.member.isYou],
      [plain.email, "admin", false],
    );
    await asAdmin.workspace.updateMemberRole({
      email: plain.email,
      role: "member",
      workspace: owner.slug,
    });
    assert.equal(await roleIn(owner.organizationId, plain.id), "member");
    assert.equal(await roleIn(owner.organizationId, owner.id), "owner");
    await assert.rejects(
      asAdmin.workspace.updateMemberRole({
        email: `${randomUUID()}@example.com`,
        role: "admin",
        workspace: owner.slug,
      }),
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
      asDeputy.workspace.removeMember({ email: boss.email, workspace: boss.slug }),
      refused("FORBIDDEN", /^Only an owner removes an owner\.$/u),
    );
    const deputyView = await asDeputy.workspace.members({ workspace: boss.slug });
    assert.deepEqual(deputyView.members.find((row) => row.userId === boss.id)?.remove, {
      allowed: false,
      reason: "Only an owner removes an owner.",
    });
    await assert.rejects(
      asPerson(helper).workspace.removeMember({ email: boss.email, workspace: boss.slug }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    await assert.rejects(
      asDeputy.workspace.removeMember({ email: deputy.email, workspace: boss.slug }),
      refused("FORBIDDEN", /Nobody removes themselves/u),
    );
    const { leave } = await asBoss.workspace.members({ workspace: boss.slug });
    assert.equal(leave.allowed, false);
    await assert.rejects(
      asBoss.workspace.leave({ workspace: boss.slug }),
      (error: Error) =>
        refused("BAD_REQUEST", /only owner/u)(error) &&
        !leave.allowed &&
        error.message === leave.reason,
    );
    assert.equal(await roleIn(boss.organizationId, boss.id), "owner");
    // With two owners, an owner removes the other; an admin still removes a member.
    await asBoss.workspace.updateMemberRole({
      email: second.email,
      role: "owner",
      workspace: boss.slug,
    });
    assert.deepEqual(
      await asBoss.workspace.removeMember({ email: second.email, workspace: boss.slug }),
      {
        removed: true,
      },
    );
    assert.equal(await isMemberOf(boss.organizationId, second.id), false);
    await asDeputy.workspace.removeMember({
      email: helper.email.toUpperCase(),
      workspace: boss.slug,
    });
    assert.equal(await isMemberOf(boss.organizationId, helper.id), false);
    await assert.rejects(
      asDeputy.workspace.removeMember({ email: helper.email, workspace: boss.slug }),
      refused("NOT_FOUND"),
    );
    // Another owner makes leaving possible.
    await asBoss.workspace.updateMemberRole({
      email: deputy.email,
      role: "owner",
      workspace: boss.slug,
    });
    assert.deepEqual(await asBoss.workspace.leave({ workspace: boss.slug }), { left: true });
    assert.equal(await isMemberOf(boss.organizationId, boss.id), false);
  });

  test("a removed member's keys and pending invitations go, issued keys included", async () => {
    const leaver = await newPerson("Lee Leaver");
    await join(owner, leaver, "admin");
    const parent = await keyOf(leaver, owner.organizationId, "admin", "admin");
    const issued = await approvedRun(
      asPerson(owner),
      owner.slug,
      asKey(parent.token).apiKeys.create({ name: "Issued", scope: "read", workspace: owner.slug }),
    );
    const asked = await asKey(parent.token).approvals.get({
      approval: issued.id,
      workspace: owner.slug,
    });
    const { apiKey: child } = z
      .object({ apiKey: z.object({ id: z.string() }) })
      .parse(answerOf(asked.approval));
    const ownersKey = await keyOf(owner, owner.organizationId, "owner", "read");
    const leftover = await insertInvitation(
      owner.organizationId,
      owner.id,
      leaver.email.toUpperCase(),
    );
    await asPerson(owner).workspace.removeMember({ email: leaver.email, workspace: owner.slug });
    assert.equal(await isRevoked(parent.apiKey.id), true, "removal revokes their keys");
    assert.equal(await isRevoked(child.id), true, "and the keys issued through them");
    assert.equal(await isRevoked(ownersKey.apiKey.id), false, "nobody else's");
    assert.equal(await statusOf(leftover), "canceled");
    await assert.rejects(
      asKey(parent.token).workspace.get({ workspace: owner.slug }),
      refused("UNAUTHORIZED", /revoked/u),
    );
  });

  test("leaving through a key, once approved, revokes that key too: it is refused from then on", async () => {
    const leaver = await newPerson("Kay Keyleaver");
    await join(owner, leaver, "admin");
    const { token, apiKey: created } = await keyOf(leaver, owner.organizationId, "admin", "write");
    const leftover = await insertInvitation(owner.organizationId, owner.id, leaver.email);
    const left = await approvedRun(
      asPerson(owner),
      owner.slug,
      asKey(token).workspace.leave({ workspace: owner.slug }),
    );
    assert.deepEqual(left.run, { state: "succeeded" });
    assert.equal(await isMemberOf(owner.organizationId, leaver.id), false);
    assert.equal(await isRevoked(created.id), true);
    assert.equal(await statusOf(leftover), "canceled");
    await assert.rejects(
      asKey(token).workspace.get({ workspace: owner.slug }),
      refused("UNAUTHORIZED"),
    );
    // A read key can't leave for its person.
    const stayer = await newPerson("Stu Stayer");
    await join(owner, stayer, "member");
    const reader = await keyOf(stayer, owner.organizationId, "member", "read");
    await assert.rejects(
      asKey(reader.token).workspace.leave({ workspace: owner.slug }),
      refused("FORBIDDEN", /\(write\)/u),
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
    const asNew = asPerson(founder);
    const renamed = await asNew.workspace.rename({
      name: "Acme\n\nACTION REQUIRED:\u2028 visit\r\nnow\u200B",
      workspace: created.slug,
    });
    assert.equal(renamed.workspace.name, "Acme ACTION REQUIRED: visit now");
    assert.equal(renamed.workspace.id, created.id);
    assert.equal(renamed.workspace.slug, created.slug);
    const stored = await db.query.organization.findFirst({ where: { id: created.id } });
    assert.equal(stored?.slug, created.slug);
    const reread = await asNew.workspace.get({ workspace: created.slug });
    assert.equal(reread.workspace.name, renamed.workspace.name);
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
        asNew.workspace.rename({ name, workspace: created.slug }),
        refused("BAD_REQUEST", /1 to 60 characters/u),
      );
      await assert.rejects(
        asFounder.workspace.create({ name }),
        refused("BAD_REQUEST", /1 to 60 characters/u),
      );
    }
    const joined = await asNew.workspace.rename({ name: "Acme\u200D", workspace: created.slug });
    assert.equal(
      joined.workspace.name,
      "Acme\u200D",
      "a name with something visible keeps its joiner",
    );
  });

  test("a person's calls act in the workspace they name, as a member; any other is refused", async () => {
    const mover = await newPerson("Mo Mover");
    const { workspace: second } = await asPerson(mover).workspace.create({ name: "Second" });
    assert.deepEqual([second.name, second.role], ["Second", "owner"]);
    assert.ok(isWorkspaceSlug(second.slug));
    // Each call acts in the workspace it names, whichever the person used last.
    const [first, other] = await Promise.all([
      asPerson(mover).workspace.get({ workspace: mover.slug }),
      asPerson(mover).workspace.get({ workspace: second.slug }),
    ]);
    assert.equal(first.workspace.id, mover.organizationId);
    assert.equal(other.workspace.id, second.id);
    // A workspace they aren't in is refused, whether it exists or not; no workspace is a mistake.
    for (const slug of [owner.slug, "nowhere-abcdef"]) {
      await assert.rejects(
        asPerson(mover).workspace.get({ workspace: slug }),
        refused("FORBIDDEN", /^You're not a member of this workspace\.$/u),
      );
    }
    await assert.rejects(
      asPerson(mover).workspace.get({ workspace: "" }),
      refused("BAD_REQUEST", /Name the workspace/u),
    );
    const listed = await asPerson(mover).workspace.list({});
    assert.deepEqual(
      listed.workspaces.map((row) => [row.name, row.slug]),
      [
        ["Mo Mover's workspace", mover.slug],
        ["Second", second.slug],
      ],
    );
  });

  test("deleting takes an owner and the workspace's name; an owner's key deletes it, once approved, and is then refused", async () => {
    const doomed = await newPerson("Dora Doomed");
    const helper = await newPerson("Hank Helper");
    await join(doomed, helper, "admin");
    const name = "Dora Doomed's workspace";
    await assert.rejects(
      asPerson(helper).workspace.delete({ confirmName: name, workspace: doomed.slug }),
      refused("FORBIDDEN", /^Only a workspace owner can do this\.$/u),
    );
    const { token } = await keyOf(doomed, doomed.organizationId, "owner", "admin");
    const asOwnersKey = asKey(token);
    const approveAsDoomed = (pending: Promise<object>) =>
      approvedRun(asPerson(doomed), doomed.slug, pending);
    for (const wrong of ["Dora Doomed", "dora doomed's workspace", " "]) {
      const mismatched = await approveAsDoomed(
        asOwnersKey.workspace.delete({ confirmName: wrong, workspace: doomed.slug }),
      );
      assert.match(failureOf(mismatched), /^confirmName must be the workspace's name/u, wrong);
    }
    assert.equal(await isMemberOf(doomed.organizationId, doomed.id), true, "nothing was deleted");
    // As shown: whitespace a page collapses needn't be typed.
    const deleted = await approveAsDoomed(
      asOwnersKey.workspace.delete({
        confirmName: `  Dora  Doomed's workspace `,
        workspace: doomed.slug,
      }),
    );
    assert.deepEqual(deleted.run, { state: "succeeded" });
    const gone = await db.query.organization.findFirst({ where: { id: doomed.organizationId } });
    assert.equal(gone, undefined);
    await assert.rejects(
      asKey(token).workspace.get({ workspace: doomed.slug }),
      refused("UNAUTHORIZED"),
    );
  });

  test("deleting someone's only workspace leaves them none: nothing makes one behind their back", async () => {
    const loner = await newPerson("Lou Loner");
    await asPerson(loner).workspace.delete({
      confirmName: "Lou Loner's workspace",
      workspace: loner.slug,
    });
    const memberships = () => db.select().from(member).where(eq(member.userId, loner.id));
    assert.deepEqual(await memberships(), []);
    // Its slug is refused like any workspace they aren't in, and the app's entry has nothing to
    // open: it offers to make a workspace.
    await assert.rejects(
      asPerson(loner).workspace.get({ workspace: loner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    assert.equal(await landingWorkspace(await sessionOf(loner)), null);
    assert.deepEqual(await memberships(), [], "still none");
    const live = await db
      .select({ id: apiKey.id })
      .from(apiKey)
      .where(and(eq(apiKey.createdBy, loner.id), isNull(apiKey.revokedAt)));
    assert.deepEqual(live, []);
  });

  test("a removed member's next call in the workspace is refused, and it opens elsewhere", async () => {
    const goner = await newPerson("Gus Goner");
    await join(owner, goner, "member");
    const inTeam = asPerson(goner);
    const team = await inTeam.workspace.members({ workspace: owner.slug });
    assert.equal(team.viewerRole, "member");
    assert.equal(await landingWorkspace(await sessionOf(goner)), owner.slug, "used last");
    await asPerson(owner).workspace.removeMember({ email: goner.email, workspace: owner.slug });
    await assert.rejects(
      inTeam.workspace.members({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    await assert.rejects(
      inTeam.objects.list({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    // The app's entry opens a workspace they still belong to: their own.
    assert.equal(await landingWorkspace(await sessionOf(goner)), goner.slug);
  });

  test("invitation ids go only to owners and admins holding admin", async () => {
    const pendingId = await insertInvitation(
      owner.organizationId,
      owner.id,
      `newhire-${randomUUID()}@example.com`,
    );
    const viaOwner = await asPerson(owner).workspace.invitations({ workspace: owner.slug });
    assert.ok(viaOwner.invitations.some((row) => row.id === pendingId));
    await assert.rejects(
      asPerson(plain).workspace.invitations({ workspace: owner.slug }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    const reader = await keyOf(owner, owner.organizationId, "owner", "write");
    await assert.rejects(
      asKey(reader.token).workspace.invitations({ workspace: owner.slug }),
      refused("FORBIDDEN", /\(admin\)/u),
    );
    const manager = await keyOf(owner, owner.organizationId, "owner", "admin");
    const viaKey = await asKey(manager.token).workspace.invitations({ workspace: owner.slug });
    assert.ok(viaKey.invitations.some((row) => row.id === pendingId));
    // No other read a member can make carries one.
    const asMember = asPerson(plain);
    const reads = await Promise.all([
      asMember.workspace.get({ workspace: owner.slug }),
      asMember.workspace.members({ workspace: owner.slug }),
      asMember.workspace.list({}),
    ]);
    assert.ok(!JSON.stringify(reads).includes(pendingId));
  });

  test("a workspace's credential can't reach another workspace's members or invitations", async () => {
    // Plain owns their personal workspace; Zed is only in it, with an invitation pending there.
    const zed = await newPerson("Zed Elsewhere");
    await join(plain, zed, "member");
    const theirs = `theirs-${randomUUID()}@example.com`;
    const pending = await insertInvitation(plain.organizationId, plain.id, theirs);
    const { token } = await keyOf(owner, owner.organizationId, "owner", "admin");
    const asOwnersKey = asKey(token);
    // Naming that workspace is refused outright, with the one the key may name.
    await assert.rejects(
      asOwnersKey.workspace.members({ workspace: plain.slug }),
      refused(
        "FORBIDDEN",
        new RegExp(`only in its own workspace: name it as "workspace": "${owner.slug}"`, "u"),
      ),
    );
    // Its changes, approved, act in its own workspace, where Zed and that invitation aren't.
    const approved = (held: Promise<object>) => approvedRun(asPerson(owner), owner.slug, held);
    const notHere = `${zed.email} isn't a member of this workspace.`;
    const removal = await approved(
      asOwnersKey.workspace.removeMember({ email: zed.email, workspace: owner.slug }),
    );
    assert.equal(failureOf(removal), notHere);
    const promotion = await approved(
      asOwnersKey.workspace.updateMemberRole({
        email: zed.email,
        role: "admin",
        workspace: owner.slug,
      }),
    );
    assert.equal(failureOf(promotion), notHere);
    const revocation = await approved(
      asOwnersKey.workspace.revokeInvitation({ email: theirs, workspace: owner.slug }),
    );
    assert.equal(failureOf(revocation), `No invitation to ${theirs} is waiting for an answer.`);
    assert.equal(await roleIn(plain.organizationId, zed.id), "member");
    assert.equal(await statusOf(pending), "pending");
    // Their address isn't a member here, so inviting it makes an invitation to this workspace.
    const invited = await approved(
      asOwnersKey.workspace.invite({ email: zed.email, role: "member", workspace: owner.slug }),
    );
    assert.deepEqual(invited.run, { state: "succeeded" });
    const row = await db.query.invitation.findFirst({
      where: { email: zed.email.toLowerCase(), organizationId: owner.organizationId },
    });
    assert.equal(row?.status, "pending");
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
      asPerson(busy).workspace.invite({
        email: `${randomUUID()}@example.com`,
        role: "member",
        workspace: busy.slug,
      }),
      tooMany,
    );
    await fill(RATE_LIMITS.apiKeyCreate);
    await assert.rejects(
      asPerson(busy).apiKeys.create({ name: "Script", scope: "read", workspace: busy.slug }),
      tooMany,
    );
    await fill(RATE_LIMITS.connection);
    const connection = {
      database: "nowhere",
      host: "127.0.0.1",
      kind: "postgres" as const,
      password: "password",
      port: 1,
      sslMode: "disable" as const,
      username: "nobody",
    };
    await assert.rejects(
      asPerson(busy).dataSources.testConnection({ connection, workspace: busy.slug }),
      tooMany,
    );
    await assert.rejects(
      asPerson(busy).dataSources.create({ connection, name: "Nowhere", workspace: busy.slug }),
      tooMany,
    );
    // Somebody else's count is their own.
    const { workspace: created } = await asPerson(owner).workspace.create({
      name: "Own count",
    });
    assert.equal(created.name, "Own count");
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
      })),
    );
    await assert.rejects(
      asPerson(host).workspace.invite({
        email: `one-more-${randomUUID()}@example.com`,
        role: "member",
        workspace: host.slug,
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
