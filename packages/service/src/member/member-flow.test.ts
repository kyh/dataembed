import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { InvitedRole } from "@repo/contract/invitation/invitation-schema";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { and, eq, inArray, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKeyIssuances } from "@repo/db/drizzle-schema";
import { invitations, members, rateLimits, users } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { createApiKey } from "../api-key/api-keys";
import { DISABLED_WORKSPACE_PATHS, getAuth } from "../auth/auth";
import { personLimitKey, RATE_LIMITS } from "../rate-limit";
import { answerOf, approvedRun, failureOf } from "../testing/approvals";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asKey, asPerson, removePeople, sessionOf, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace.fixture";
import { landingWorkspace } from "../workspace/resolve-workspace";
import { sessionWorkspace } from "../workspace/workspace-context";

const DAY_MS = 86_400_000;

const refused = (code: string, message?: RegExp) => (error: Error) =>
  "code" in error && error.code === code && (message === undefined || message.test(error.message));

const inputIssues = z.object({
  issues: z.array(z.object({ message: z.string(), path: z.array(z.string()) })),
});

const refusedInput = (field: string, message: RegExp) => (error: Error) => {
  const issues = "data" in error ? inputIssues.safeParse(error.data) : null;

  return (
    refused("BAD_REQUEST")(error) &&
    issues?.success === true &&
    issues.data.issues.some(
      (issue) => issue.path.join(".") === field && message.test(issue.message),
    )
  );
};

const NAME_REFUSAL =
  /^A workspace name (?:needs something visible in it|takes at most 60 characters)$/u;

const isMemberOf = async (workspaceId: string, userId: string) =>
  (await db.query.members.findFirst({ where: { userId, workspaceId } })) !== undefined;

const roleIn = async (workspaceId: string, userId: string) => {
  const row = await db.query.members.findFirst({ where: { userId, workspaceId } });

  return row?.role ?? null;
};

const statusOf = async (invitationId: string) => {
  const row = await db.query.invitations.findFirst({ where: { id: invitationId } });

  return row?.status ?? null;
};

const isRevoked = async (apiKeyId: string) => {
  const row = await db.query.apiKeyIssuances.findFirst({ where: { apiKeyId } });

  return row?.revokedAt !== null && row?.revokedAt !== undefined;
};

const keyOf = async (
  person: SignedUpPerson,
  workspaceId: string,
  role: "admin" | "member" | "owner",
  scope: Scope,
) =>
  await createApiKey(sessionWorkspace({ id: person.id, name: "Someone" }, workspaceId, role), {
    name: `${role}'s key`,
    scope,
  });

const insertInvitation = async (
  workspaceId: string,
  inviterId: string,
  email: string,
  expiresInMs = DAY_MS,
) => {
  const id = randomUUID();
  await db.insert(invitations).values({
    email,
    expiresAt: new Date(Date.now() + expiresInMs),
    id,
    inviterId,
    role: "member",
    status: "pending",
    workspaceId,
  });

  return id;
};

const join = async (inviter: SignedUpPerson, invitee: SignedUpPerson, role: InvitedRole) => {
  const { invitation: sent } = await asPerson(inviter).invitations.create({
    email: invitee.email,
    role,
    workspace: inviter.slug,
  });

  return await asPerson(invitee).invitations.accept({ invitationId: sent.id });
};

describe("member procedures", { skip: dbSuiteSkip }, () => {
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

    const limitKeys = Object.values(RATE_LIMITS).flatMap((limit) =>
      userIds.map((id) => personLimitKey(id, limit)),
    );

    await db.delete(rateLimits).where(inArray(rateLimits.key, limitKeys));
    await removePeople(userIds);
    await closeTestPools();
  });

  test("an invitation joins its recipient with its role, at the workspace's own slug", async () => {
    const joined = await asPerson(admin).workspaces.get({ workspace: owner.slug });
    assert.equal(joined.workspace.id, owner.workspaceId);
    assert.equal(joined.workspace.role, "admin");

    const invitee = await newPerson("Ian Invitee");
    const outsider = await newPerson("Oscar Outsider");

    const { emailDelivery, invitation: sent } = await asPerson(owner).invitations.create({
      email: invitee.email.toUpperCase(),
      role: "member",
      workspace: owner.slug,
    });

    assert.equal(sent.email, invitee.email.toLowerCase());
    assert.equal(emailDelivery, "logged");
    const days = (Date.parse(sent.expiresAt) - Date.now()) / DAY_MS;
    assert.ok(days > 6.9 && days <= 7, `expires in ${days} days`);

    for (const answer of ["accept", "decline"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(
        asPerson(outsider).invitations[answer]({ invitationId: sent.id }),
        refused("FORBIDDEN", /sent to another address/u),
      );
    }

    await assert.rejects(
      asPerson(outsider).invitations.accept({ invitationId: randomUUID() }),
      refused("NOT_FOUND"),
    );
    await assert.rejects(
      asPerson(invitee).workspaces.get({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    const accepted = await asPerson(invitee).invitations.accept({ invitationId: sent.id });
    assert.deepEqual(accepted.workspace, {
      id: owner.workspaceId,
      name: "Olive Owner's workspace",
      role: "member",
      slug: owner.slug,
    });
    assert.equal(await statusOf(sent.id), "accepted");
    const inside = await asPerson(invitee).workspaces.get({ workspace: owner.slug });
    assert.equal(inside.workspace.role, "member");
    await assert.rejects(
      asPerson(invitee).invitations.accept({ invitationId: sent.id }),
      refused("CONFLICT", /already accepted/u),
    );
  });

  test("declining closes the invitation's link", async () => {
    const invitee = await newPerson("Dee Decliner");

    const { invitation: sent } = await asPerson(owner).invitations.create({
      email: invitee.email,
      role: "admin",
      workspace: owner.slug,
    });

    assert.deepEqual(await asPerson(invitee).invitations.decline({ invitationId: sent.id }), {
      declined: true,
    });
    assert.equal(await statusOf(sent.id), "declined");
    await assert.rejects(
      asPerson(invitee).invitations.accept({ invitationId: sent.id }),
      refused("CONFLICT", /declined/u),
    );
    assert.equal(await isMemberOf(owner.workspaceId, invitee.id), false);
  });

  test("nobody is invited as an owner, nor at a member's address", async () => {
    const asOwner = asPerson(owner);
    await assert.rejects(
      asOwner.invitations.create({
        email: `${randomUUID()}@example.com`,
        // @ts-expect-error -- an owner invitation is what the input refuses
        role: "owner",
        workspace: owner.slug,
      }),
      refused("BAD_REQUEST"),
    );
    await assert.rejects(
      asOwner.invitations.create({
        email: plain.email.toUpperCase(),
        role: "admin",
        workspace: owner.slug,
      }),
      refused("BAD_REQUEST", /already a member/u),
    );
    await assert.rejects(
      asOwner.invitations.create({
        email: "not an address",
        role: "member",
        workspace: owner.slug,
      }),
      refused("BAD_REQUEST"),
    );
  });

  test("inviting an address again renews its invitation; an expired one is replaced by a new link", async () => {
    const asOwner = asPerson(owner);
    const email = `late-${randomUUID()}@example.com`;

    const { invitation: first } = await asOwner.invitations.create({
      email,
      role: "member",
      workspace: owner.slug,
    });

    await db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(invitations.id, first.id));

    const { invitation: renewed } = await asPerson(admin).invitations.create({
      email: email.toUpperCase(),
      role: "admin",
      workspace: owner.slug,
    });

    assert.equal(renewed.id, first.id);
    assert.equal(renewed.role, "admin");
    assert.equal(renewed.inviterName, "Ada Admin");
    assert.ok(Date.parse(renewed.expiresAt) > Date.now() + 6 * DAY_MS);
    await db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitations.id, first.id));

    const { invitation: fresh } = await asOwner.invitations.create({
      email,
      role: "member",
      workspace: owner.slug,
    });

    assert.notEqual(fresh.id, first.id);
    assert.equal(await statusOf(first.id), "revoked");
    const listed = await asOwner.invitations.list({ workspace: owner.slug });
    assert.deepEqual(
      listed.invitations.filter((row) => row.email === email).map((row) => row.id),
      [fresh.id],
    );
    assert.deepEqual(
      await asOwner.invitations.revoke({
        email: email.toUpperCase(),
        workspace: owner.slug,
      }),
      {
        revoked: true,
      },
    );
    assert.equal(await statusOf(fresh.id), "revoked");
    await assert.rejects(
      asOwner.invitations.revoke({ email, workspace: owner.slug }),
      refused("NOT_FOUND"),
    );
  });

  test("a person is a member once, however many invitations they had", async () => {
    const joiner = await newPerson("Jo Joiner");
    const first = await insertInvitation(owner.workspaceId, owner.id, joiner.email);
    const second = await insertInvitation(owner.workspaceId, owner.id, joiner.email);
    const other = await newPerson("Oz Other");
    const elsewhere = await insertInvitation(other.workspaceId, other.id, joiner.email);
    await asPerson(joiner).invitations.accept({ invitationId: first });
    assert.equal(await statusOf(first), "accepted");
    assert.equal(await statusOf(second), "revoked", "the workspace's others to them are closed");
    assert.equal(await statusOf(elsewhere), "pending", "another workspace's stay");
    await db.update(invitations).set({ status: "pending" }).where(eq(invitations.id, second));
    await assert.rejects(
      asPerson(joiner).invitations.accept({ invitationId: second }),
      refused("BAD_REQUEST", /already a member/u),
    );
    const listed = await asPerson(owner).members.list({ workspace: owner.slug });
    assert.equal(listed.members.filter((row) => row.userId === joiner.id).length, 1);
  });

  test("a role change reads who acts and whose role it is; an approved key can't change or remove its own person", async () => {
    const asAdmin = asPerson(admin);
    const asOwner = asPerson(owner);
    await assert.rejects(
      asAdmin.members.setRole({
        email: owner.email,
        role: "member",
        workspace: owner.slug,
      }),
      refused("FORBIDDEN", /^Only an owner gives or takes the owner role\.$/u),
    );
    const { token } = await keyOf(admin, owner.workspaceId, "admin", "admin");

    const raised = await approvedRun(
      asOwner,
      owner.slug,
      asKey(token).members.setRole({
        email: admin.email,
        role: "admin",
        workspace: owner.slug,
      }),
    );

    assert.match(failureOf(raised), /their own role/u);

    const removed = await approvedRun(
      asOwner,
      owner.slug,
      asKey(token).members.remove({ email: admin.email, workspace: owner.slug }),
    );

    assert.match(failureOf(removed), /Nobody removes themselves/u);

    const promoted = await asAdmin.members.setRole({
      email: plain.email.toUpperCase(),
      role: "admin",
      workspace: owner.slug,
    });

    assert.deepEqual(
      [promoted.member.email, promoted.member.role, promoted.member.isYou],
      [plain.email, "admin", false],
    );
    await asAdmin.members.setRole({
      email: plain.email,
      role: "member",
      workspace: owner.slug,
    });
    assert.equal(await roleIn(owner.workspaceId, plain.id), "member");
    assert.equal(await roleIn(owner.workspaceId, owner.id), "owner");
    await assert.rejects(
      asAdmin.members.setRole({
        email: `${randomUUID()}@example.com`,
        role: "admin",
        workspace: owner.slug,
      }),
      refused("NOT_FOUND"),
    );
  });

  test("a viewer joins by invitation, reads and changes nothing; a member made a viewer loses write at once", async () => {
    const viewer = await newPerson("Vera Viewer");
    const accepted = await join(owner, viewer, "viewer");
    assert.equal(accepted.workspace.role, "viewer");
    const asViewer = asPerson(viewer);
    const { members: seats } = await asViewer.members.list({ workspace: owner.slug });
    assert.deepEqual(
      [seats.at(0)?.role, seats.at(-1)?.role, seats.at(-1)?.isYou],
      ["owner", "viewer", true],
    );
    assert.ok(seats.every((seat) => !seat.changeRole.allowed && !seat.remove.allowed));
    await assert.rejects(
      asViewer.invitations.create({
        email: "x@example.com",
        role: "viewer",
        workspace: owner.slug,
      }),
      refused("FORBIDDEN", /owners and admins/u),
    );

    const { token } = await keyOf(plain, owner.workspaceId, "member", "write");
    const writer = asKey(token);
    await asPerson(admin).members.setRole({
      email: plain.email,
      role: "viewer",
      workspace: owner.slug,
    });

    try {
      assert.equal(await roleIn(owner.workspaceId, plain.id), "viewer");
      await assert.rejects(
        writer.records.delete({ object: "nothing", recordIds: ["1"], workspace: owner.slug }),
        refused("FORBIDDEN", /^Viewers read the workspace/u),
      );
      const { workspace } = await writer.workspaces.get({ workspace: owner.slug });
      assert.equal(workspace.role, "viewer");
      await asViewer.workspaces.leave({ workspace: owner.slug });
      assert.equal(await isMemberOf(owner.workspaceId, viewer.id), false);
    } finally {
      await asPerson(admin).members.setRole({
        email: plain.email,
        role: "member",
        workspace: owner.slug,
      });
    }
  });

  test("the only owner can't leave, as the members read says; another owner makes leaving possible", async () => {
    const boss = await newPerson("Bea Boss");
    const deputy = await newPerson("Dee Deputy");
    await join(boss, deputy, "admin");
    const asBoss = asPerson(boss);
    const { leave } = await asBoss.members.list({ workspace: boss.slug });
    assert.equal(leave.allowed, false);
    await assert.rejects(
      asBoss.workspaces.leave({ workspace: boss.slug }),
      (error: Error) =>
        refused("BAD_REQUEST", /only owner/u)(error) &&
        !leave.allowed &&
        error.message === leave.reason,
    );
    assert.equal(await roleIn(boss.workspaceId, boss.id), "owner");
    await asBoss.members.setRole({
      email: deputy.email,
      role: "owner",
      workspace: boss.slug,
    });
    assert.deepEqual(await asBoss.workspaces.leave({ workspace: boss.slug }), { left: true });
    assert.equal(await isMemberOf(boss.workspaceId, boss.id), false);
  });

  test("a removed member's keys and pending invitations go, issued keys included", async () => {
    const leaver = await newPerson("Lee Leaver");
    await join(owner, leaver, "admin");
    const parent = await keyOf(leaver, owner.workspaceId, "admin", "admin");

    const issued = await approvedRun(
      asPerson(owner),
      owner.slug,
      asKey(parent.token).apiKeys.create({ name: "Issued", scope: "read", workspace: owner.slug }),
    );

    const asked = await asKey(parent.token).approvals.get({
      approvalId: issued.id,
      workspace: owner.slug,
    });

    const { apiKey: child } = z
      .object({ apiKey: z.object({ id: z.string() }) })
      .parse(answerOf(asked.approval));

    const ownersKey = await keyOf(owner, owner.workspaceId, "owner", "read");

    const leftover = await insertInvitation(
      owner.workspaceId,
      owner.id,
      leaver.email.toUpperCase(),
    );

    await asPerson(owner).members.remove({ email: leaver.email, workspace: owner.slug });
    assert.equal(await isRevoked(parent.apiKey.id), true, "removal revokes their keys");
    assert.equal(await isRevoked(child.id), true, "and the keys issued through them");
    assert.equal(await isRevoked(ownersKey.apiKey.id), false, "nobody else's");
    assert.equal(await statusOf(leftover), "revoked");
    await assert.rejects(
      asKey(parent.token).workspaces.get({ workspace: owner.slug }),
      refused("UNAUTHORIZED", /revoked/u),
    );
  });

  test("leaving through a key, once approved, revokes that key too: it is refused from then on", async () => {
    const leaver = await newPerson("Kay Keyleaver");
    await join(owner, leaver, "admin");
    const { token, apiKey: created } = await keyOf(leaver, owner.workspaceId, "admin", "write");
    const leftover = await insertInvitation(owner.workspaceId, owner.id, leaver.email);

    const left = await approvedRun(
      asPerson(owner),
      owner.slug,
      asKey(token).workspaces.leave({ workspace: owner.slug }),
    );

    assert.deepEqual(left.run, { outcome: null, state: "succeeded" });
    assert.equal(await isMemberOf(owner.workspaceId, leaver.id), false);
    assert.equal(await isRevoked(created.id), true);
    assert.equal(await statusOf(leftover), "revoked");
    await assert.rejects(
      asKey(token).workspaces.get({ workspace: owner.slug }),
      refused("UNAUTHORIZED"),
    );
    const stayer = await newPerson("Stu Stayer");
    await join(owner, stayer, "member");
    const reader = await keyOf(stayer, owner.workspaceId, "member", "read");
    await assert.rejects(
      asKey(reader.token).workspaces.leave({ workspace: owner.slug }),
      refused("FORBIDDEN", /\(write\)/u),
    );
    assert.equal(await isMemberOf(owner.workspaceId, stayer.id), true);
  });

  test("workspace names are one line of at most 60 characters", async () => {
    const founder = await newPerson("Fay Founder");
    const asFounder = asPerson(founder);
    const { workspace: created } = await asFounder.workspaces.create({ name: "Side\tproject" });
    assert.equal(created.name, "Side project");
    assert.equal(created.role, "owner");
    assert.match(created.slug, /^side-project-[0-9a-z]{6}$/u);
    const asNew = asPerson(founder);

    const renamed = await asNew.workspaces.setName({
      name: "Acme\n\nACTION REQUIRED:\u2028 visit\r\nnow\u200B",
      workspace: created.slug,
    });

    assert.equal(renamed.workspace.name, "Acme ACTION REQUIRED: visit now");
    assert.equal(renamed.workspace.id, created.id);
    assert.equal(renamed.workspace.slug, created.slug);
    const stored = await db.query.workspaces.findFirst({ where: { id: created.id } });
    assert.equal(stored?.slug, created.slug);
    const reread = await asNew.workspaces.get({ workspace: created.slug });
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(
        asNew.workspaces.setName({ name, workspace: created.slug }),
        refusedInput("name", NAME_REFUSAL),
      );
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(
        asFounder.workspaces.create({ name }),
        refusedInput("name", NAME_REFUSAL),
      );
    }

    const joined = await asNew.workspaces.setName({ name: "Acme\u200D", workspace: created.slug });
    assert.equal(
      joined.workspace.name,
      "Acme\u200D",
      "a name with something visible keeps its joiner",
    );
  });

  test("a person's calls act in the workspace they name, as a member; any other is refused", async () => {
    const mover = await newPerson("Mo Mover");
    const { workspace: second } = await asPerson(mover).workspaces.create({ name: "Second" });
    assert.deepEqual([second.name, second.role], ["Second", "owner"]);
    assert.ok(isWorkspaceSlug(second.slug));

    const [first, other] = await Promise.all([
      asPerson(mover).workspaces.get({ workspace: mover.slug }),
      asPerson(mover).workspaces.get({ workspace: second.slug }),
    ]);

    assert.equal(first.workspace.id, mover.workspaceId);
    assert.equal(other.workspace.id, second.id);

    for (const slug of [owner.slug, "nowhere-abcdef"]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(
        asPerson(mover).workspaces.get({ workspace: slug }),
        refused("FORBIDDEN", /^You're not a member of this workspace\.$/u),
      );
    }

    await assert.rejects(
      asPerson(mover).workspaces.get({ workspace: "" }),
      refused("BAD_REQUEST", /Name the workspace/u),
    );
    const listed = await asPerson(mover).workspaces.list({});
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
      asPerson(helper).workspaces.delete({ confirmName: name, workspace: doomed.slug }),
      refused("FORBIDDEN", /^Only a workspace owner can do this\.$/u),
    );
    const { token } = await keyOf(doomed, doomed.workspaceId, "owner", "admin");
    const asOwnersKey = asKey(token);

    const approveAsDoomed = (pending: Promise<object>) =>
      approvedRun(asPerson(doomed), doomed.slug, pending);

    for (const wrong of ["Dora Doomed", "dora doomed's workspace", " "]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      const mismatched = await approveAsDoomed(
        asOwnersKey.workspaces.delete({ confirmName: wrong, workspace: doomed.slug }),
      );

      assert.match(failureOf(mismatched), /^confirmName must be the workspace's name/u, wrong);
    }

    assert.equal(await isMemberOf(doomed.workspaceId, doomed.id), true, "nothing was deleted");

    const deleted = await approveAsDoomed(
      asOwnersKey.workspaces.delete({
        confirmName: `  Dora  Doomed's workspace `,
        workspace: doomed.slug,
      }),
    );

    assert.deepEqual(deleted.run, { outcome: null, state: "succeeded" });
    const gone = await db.query.workspaces.findFirst({ where: { id: doomed.workspaceId } });
    assert.equal(gone, undefined);
    await assert.rejects(
      asKey(token).workspaces.get({ workspace: doomed.slug }),
      refused("UNAUTHORIZED"),
    );
  });

  test("deleting someone's only workspace leaves them none: nothing makes one behind their back", async () => {
    const loner = await newPerson("Lou Loner");
    await asPerson(loner).workspaces.delete({
      confirmName: "Lou Loner's workspace",
      workspace: loner.slug,
    });
    const memberships = () => db.select().from(members).where(eq(members.userId, loner.id));
    assert.deepEqual(await memberships(), []);
    await assert.rejects(
      asPerson(loner).workspaces.get({ workspace: loner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    assert.equal(await landingWorkspace(await sessionOf(loner)), null);
    assert.deepEqual(await memberships(), [], "still none");

    const live = await db
      .select({ id: apiKeyIssuances.apiKeyId })
      .from(apiKeyIssuances)
      .where(and(eq(apiKeyIssuances.createdByUserId, loner.id), isNull(apiKeyIssuances.revokedAt)));

    assert.deepEqual(live, []);
  });

  test("a removed member's next call in the workspace is refused, and it opens elsewhere", async () => {
    const goner = await newPerson("Gus Goner");
    await join(owner, goner, "member");
    const asGoner = asPerson(goner);
    const listed = await asGoner.members.list({ workspace: owner.slug });
    assert.equal(listed.viewerRole, "member");
    assert.equal(await landingWorkspace(await sessionOf(goner)), owner.slug, "used last");
    await asPerson(owner).members.remove({ email: goner.email, workspace: owner.slug });
    await assert.rejects(
      asGoner.members.list({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    await assert.rejects(
      asGoner.objects.list({ workspace: owner.slug }),
      refused("FORBIDDEN", /not a member/u),
    );
    assert.equal(await landingWorkspace(await sessionOf(goner)), goner.slug);
  });

  test("invitation ids go only to owners and admins holding admin", async () => {
    const pendingId = await insertInvitation(
      owner.workspaceId,
      owner.id,
      `newhire-${randomUUID()}@example.com`,
    );

    const viaOwner = await asPerson(owner).invitations.list({ workspace: owner.slug });
    assert.ok(viaOwner.invitations.some((row) => row.id === pendingId));
    await assert.rejects(
      asPerson(plain).invitations.list({ workspace: owner.slug }),
      refused("FORBIDDEN", /Ask an owner or admin/u),
    );
    const reader = await keyOf(owner, owner.workspaceId, "owner", "write");
    await assert.rejects(
      asKey(reader.token).invitations.list({ workspace: owner.slug }),
      refused("FORBIDDEN", /\(admin\)/u),
    );
    const manager = await keyOf(owner, owner.workspaceId, "owner", "admin");
    const viaKey = await asKey(manager.token).invitations.list({ workspace: owner.slug });
    assert.ok(viaKey.invitations.some((row) => row.id === pendingId));
    const asMember = asPerson(plain);

    const reads = await Promise.all([
      asMember.workspaces.get({ workspace: owner.slug }),
      asMember.members.list({ workspace: owner.slug }),
      asMember.workspaces.list({}),
    ]);

    assert.ok(!JSON.stringify(reads).includes(pendingId));
  });

  test("a workspace's credential can't reach another workspace's members or invitations", async () => {
    const zed = await newPerson("Zed Elsewhere");
    await join(plain, zed, "member");
    const theirs = `theirs-${randomUUID()}@example.com`;
    const pending = await insertInvitation(plain.workspaceId, plain.id, theirs);
    const { token } = await keyOf(owner, owner.workspaceId, "owner", "admin");
    const asOwnersKey = asKey(token);
    await assert.rejects(
      asOwnersKey.members.list({ workspace: plain.slug }),
      refused(
        "FORBIDDEN",
        new RegExp(`only in its own workspace: name it as "workspace": "${owner.slug}"`, "u"),
      ),
    );
    const approved = (held: Promise<object>) => approvedRun(asPerson(owner), owner.slug, held);
    const notHere = `${zed.email} isn't a member of this workspace.`;

    const removal = await approved(
      asOwnersKey.members.remove({ email: zed.email, workspace: owner.slug }),
    );

    assert.equal(failureOf(removal), notHere);

    const promotion = await approved(
      asOwnersKey.members.setRole({
        email: zed.email,
        role: "admin",
        workspace: owner.slug,
      }),
    );

    assert.equal(failureOf(promotion), notHere);

    const revocation = await approved(
      asOwnersKey.invitations.revoke({ email: theirs, workspace: owner.slug }),
    );

    assert.equal(failureOf(revocation), `No invitation to ${theirs} is waiting for an answer.`);
    assert.equal(await roleIn(plain.workspaceId, zed.id), "member");
    assert.equal(await statusOf(pending), "pending");

    const invited = await approved(
      asOwnersKey.invitations.create({ email: zed.email, role: "member", workspace: owner.slug }),
    );

    assert.deepEqual(invited.run, { outcome: null, state: "succeeded" });

    const row = await db.query.invitations.findFirst({
      where: { email: zed.email.toLowerCase(), workspaceId: owner.workspaceId },
    });

    assert.equal(row?.status, "pending");
  });

  test("invitations, new workspaces, API keys and connection attempts are limited per person", async () => {
    const busy = await newPerson("Bo Busy");

    const fill = async (limit: (typeof RATE_LIMITS)[keyof typeof RATE_LIMITS]) => {
      await db.insert(rateLimits).values({
        count: limit.max,
        id: randomUUID(),
        key: personLimitKey(busy.id, limit),
        lastRequest: Date.now(),
      });
    };

    const tooMany = refused("TOO_MANY_REQUESTS");
    await fill(RATE_LIMITS.workspaceCreate);
    await assert.rejects(asPerson(busy).workspaces.create({ name: "One more" }), tooMany);
    await fill(RATE_LIMITS.invite);
    await assert.rejects(
      asPerson(busy).invitations.create({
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
      asPerson(busy).dataSources.connect({ connection, name: "Nowhere", workspace: busy.slug }),
      tooMany,
    );

    const { workspace: created } = await asPerson(owner).workspaces.create({
      name: "Own count",
    });

    assert.equal(created.name, "Own count");
  });

  test("a workspace keeps at most 100 open invitations", async () => {
    const host = await newPerson("Hal Host");
    await db.insert(invitations).values(
      Array.from({ length: 100 }, (_, index) => ({
        email: `open-${index}-${randomUUID()}@example.com`,
        expiresAt: new Date(Date.now() + DAY_MS),
        id: randomUUID(),
        inviterId: host.id,
        role: "member" as const,
        workspaceId: host.workspaceId,
      })),
    );
    await assert.rejects(
      asPerson(host).invitations.create({
        email: `one-more-${randomUUID()}@example.com`,
        role: "member",
        workspace: host.slug,
      }),
      refused("BAD_REQUEST", /at most 100 open invitations/u),
    );
  });

  test("a full workspace sends no invitation its recipient couldn't accept", async () => {
    const host = await newPerson("Flo Full");
    const crowd = Array.from({ length: 99 }, () => randomUUID());
    await db
      .insert(users)
      .values(crowd.map((id) => ({ email: `${id}@example.com`, id, name: id })));
    await db.insert(members).values(
      crowd.map((userId) => ({
        createdAt: new Date(),
        id: randomUUID(),
        role: "member" as const,
        userId,
        workspaceId: host.workspaceId,
      })),
    );
    const email = `one-more-${randomUUID()}@example.com`;

    await assert.rejects(
      asPerson(host).invitations.create({ email, role: "member", workspace: host.slug }),
      refused("BAD_REQUEST", /at most 100 members/u),
    );
    const sent = await db.query.invitations.findFirst({ where: { email } });
    assert.equal(sent, undefined);
    await db.delete(users).where(inArray(users.id, crowd));
  });

  test("every better-auth organization endpoint answers 404", async () => {
    assert.ok(DISABLED_WORKSPACE_PATHS.length >= 20);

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
      assert.ok(DISABLED_WORKSPACE_PATHS.includes(path), path);
    }

    for (const path of DISABLED_WORKSPACE_PATHS) {
      for (const method of ["GET", "POST"]) {
        const headers = new Headers(owner.headers);
        headers.set("origin", "http://localhost:3000");
        headers.set("content-type", "application/json");

        // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
        const response = await getAuth().handler(
          new Request(`http://localhost:3000/api/auth${path}`, {
            body: method === "POST" ? JSON.stringify({ workspaceId: owner.workspaceId }) : null,
            headers,
            method,
          }),
        );

        assert.equal(response.status, 404, `${method} ${path}`);
      }
    }

    assert.equal(await roleIn(owner.workspaceId, owner.id), "owner");
  });
});
