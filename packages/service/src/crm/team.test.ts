// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { createRouterClient } from "@orpc/server";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";

import type { Session } from "../auth/auth";
import { appRouter } from "../root-router";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { getInvitation, listMembers, listPendingInvitations, listWorkspaces } from "./team";

/**
 * The team page's reads: members with what the viewer may do to each (mirroring better-auth's
 * own rules), pending invitations for admins only, the caller's workspaces, and an invitation as
 * its link shows it to whoever opens it.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const hasCode = (code: string) => (error: Error) => "code" in error && error.code === code;

interface Person {
  email: string;
  memberId: string;
  name: string;
  userId: string;
}

const DAY = 86_400_000;

/** The inviter's address as an invitation's link shows it to `viewer`. */
const inviterEmailOf = async (viewer: { email: string; id: string }, invitationId: string) => {
  const details = await getInvitation(viewer, invitationId);
  return details.inviterEmail;
};

describe("team reads", { skip }, () => {
  let owner: TestWorkspace;
  let admin: Person;
  let plain: Person;
  let other: TestWorkspace;
  const extraUsers: string[] = [];
  const extraOrganizations: string[] = [];

  /** A user who joins the owner's workspace with `role` (stored as given, lists included). */
  const join = async (name: string, role: string, email?: string): Promise<Person> => {
    const userId = randomUUID();
    const address = email ?? `${userId}@example.com`;
    await db.insert(user).values({ email: address, id: userId, name });
    extraUsers.push(userId);
    const memberId = randomUUID();
    await db.insert(member).values({
      createdAt: new Date(),
      id: memberId,
      organizationId: owner.organizationId,
      role,
      userId,
    });
    return { email: address, memberId, name, userId };
  };

  const contextOf = (person: { userId: string; name?: string }, role: string): WorkspaceContext =>
    createWorkspaceContext({
      actor: { id: person.userId, name: person.name ?? "Someone", type: "user" },
      organizationId: owner.organizationId,
      role,
      userId: person.userId,
    });

  const invite = async (values: {
    email: string;
    expiresInMs: number;
    role: string;
    status: string;
  }) => {
    const id = randomUUID();
    await db.insert(invitation).values({
      createdAt: new Date(),
      email: values.email,
      expiresAt: new Date(Date.now() + values.expiresInMs),
      id,
      inviterId: owner.userId,
      organizationId: owner.organizationId,
      role: values.role,
      status: values.status,
    });
    return id;
  };

  before(async () => {
    owner = await createTestWorkspace("Olive Owner");
    other = await createTestWorkspace("Ozzie Outsider");
    admin = await join("Ada Admin", "admin");
    plain = await join("Max Member", "member");
  });

  after(async () => {
    if (extraOrganizations.length > 0) {
      await db.delete(organization).where(inArray(organization.id, extraOrganizations));
    }
    if (extraUsers.length > 0) {
      await db.delete(user).where(inArray(user.id, extraUsers));
    }
    await owner.remove();
    await other.remove();
    await closeTestPools();
  });

  test("an admin may manage members but not the owner", async () => {
    const view = await listMembers(contextOf(admin, "admin"));
    assert.equal(view.viewerRole, "admin");
    assert.deepEqual(view.assignableRoles, ["admin", "member"]);
    assert.equal(view.canInvite, true);
    assert.equal(view.canLeave, true);
    assert.deepEqual(
      view.members.map((row) => [row.name, row.role, row.isYou, row.canChangeRole, row.canRemove]),
      [
        ["Olive Owner", "owner", false, false, false],
        ["Ada Admin", "admin", true, false, false],
        ["Max Member", "member", false, true, true],
      ],
    );
    const [first] = view.members;
    assert.equal(first?.userId, owner.userId);
    assert.ok(first && !Number.isNaN(Date.parse(first.joinedAt)));
  });

  test("the last owner can't be demoted, removed or leave; a member manages nobody", async () => {
    const asOwner = await listMembers(
      contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
    );
    assert.equal(asOwner.viewerRole, "owner");
    assert.deepEqual(asOwner.assignableRoles, ["owner", "admin", "member"]);
    assert.equal(asOwner.canLeave, false);
    const self = asOwner.members.find((row) => row.isYou);
    assert.deepEqual([self?.canChangeRole, self?.canRemove], [false, false]);
    assert.ok(asOwner.members.filter((row) => !row.isYou).every((row) => row.canRemove));

    const asMember = await listMembers(contextOf(plain, "member"));
    assert.equal(asMember.canInvite, false);
    assert.equal(asMember.canLeave, true);
    assert.deepEqual(asMember.assignableRoles, []);
    assert.ok(asMember.members.every((row) => !row.canChangeRole && !row.canRemove));
  });

  test("a role list reads as its strongest role; a second owner can be managed by an owner", async () => {
    const coOwner = await join("Bea Both", "member,owner");
    try {
      const asOwner = await listMembers(
        contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
      );
      assert.equal(asOwner.canLeave, true, "another owner remains");
      const both = asOwner.members.find((row) => row.userId === coOwner.userId);
      assert.deepEqual([both?.role, both?.canChangeRole, both?.canRemove], ["owner", true, true]);
      assert.deepEqual(
        asOwner.members.map((row) => row.name),
        ["Bea Both", "Olive Owner", "Ada Admin", "Max Member"],
      );
      const asAdmin = await listMembers(contextOf(admin, "admin"));
      assert.ok(
        asAdmin.members.filter((row) => row.role === "owner").every((row) => !row.canRemove),
      );
    } finally {
      await db.delete(member).where(eq(member.id, coOwner.memberId));
    }
  });

  test("a person's workspaces are listed by name, marking the current one", async () => {
    const extra = randomUUID();
    extraOrganizations.push(extra);
    await db.insert(organization).values({
      createdAt: new Date(),
      id: extra,
      name: "Aardvark Labs",
      slug: `test-${extra}`,
    });
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: extra,
      role: "admin,member",
      userId: plain.userId,
    });
    const { workspaces } = await listWorkspaces(contextOf(plain, "member"));
    assert.deepEqual(
      workspaces.map((row) => [row.name, row.role, row.current]),
      [
        ["Aardvark Labs", "admin", false],
        ["Olive Owner's workspace", "member", true],
      ],
    );
  });

  test("pending invitations are for admins only, expired ones included", async () => {
    const live = await invite({
      email: "new@x.io",
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });
    const stale = await invite({
      email: "old@x.io",
      expiresInMs: -DAY,
      role: "admin",
      status: "pending",
    });
    await invite({ email: "done@x.io", expiresInMs: DAY, role: "member", status: "accepted" });
    await invite({ email: "gone@x.io", expiresInMs: DAY, role: "member", status: "canceled" });

    const { invitations } = await listPendingInvitations(contextOf(admin, "admin"));
    const byId = new Map(invitations.map((row) => [row.id, row]));
    assert.deepEqual(
      [...byId.keys()].toSorted(),
      [live, stale].toSorted(),
      "accepted and canceled ones aren't pending",
    );
    assert.deepEqual(
      [byId.get(live)?.expired, byId.get(live)?.role, byId.get(live)?.inviterName],
      [false, "member", "Olive Owner"],
    );
    assert.deepEqual([byId.get(stale)?.expired, byId.get(stale)?.role], [true, "admin"]);

    await assert.rejects(listPendingInvitations(contextOf(plain, "member")), hasCode("FORBIDDEN"));
    const viaKey = createRouterClient(appRouter, {
      context: {
        apiKey: {
          key: {
            creatorRole: "owner",
            id: randomUUID(),
            name: "Script",
            organizationId: owner.organizationId,
            scopes: ["records:read", "schema:read"],
          },
          ok: true,
        },
        db,
        headers: new Headers(),
        session: null,
      },
    });
    await assert.rejects(viaKey.workspace.invitations(), hasCode("FORBIDDEN"));
    await assert.rejects(viaKey.workspace.members(), hasCode("FORBIDDEN"));
  });

  test("an invitation link shows its status, whom it is for and a masked address", async () => {
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.userId));
    const outsider = { email: "Invitee@Example.COM", id: other.userId };
    const pending = await invite({
      email: "invitee@example.com",
      expiresInMs: DAY,
      role: "admin",
      status: "pending",
    });
    const details = await getInvitation(outsider, pending);
    assert.deepEqual(details, {
      alreadyMember: false,
      expiresAt: details.expiresAt,
      forYou: true,
      id: pending,
      invitedEmailHint: "i•••@example.com",
      inviterEmail: `${owner.userId}@example.com`,
      inviterName: "Olive Owner",
      role: "admin",
      status: "pending",
      workspaceId: null,
      workspaceName: "Olive Owner's workspace",
    });
    const asSomeoneElse = await getInvitation({ email: admin.email, id: admin.userId }, pending);
    assert.deepEqual(
      [
        asSomeoneElse.forYou,
        asSomeoneElse.alreadyMember,
        asSomeoneElse.workspaceId,
        asSomeoneElse.inviterEmail,
      ],
      [false, true, owner.organizationId, null],
    );

    const statusOf = async (status: string, expiresInMs: number) => {
      const id = await invite({
        email: "invitee@example.com",
        expiresInMs,
        role: "member",
        status,
      });
      const shown = await getInvitation(outsider, id);
      return shown.status;
    };
    assert.equal(await statusOf("pending", -DAY), "expired");
    assert.equal(await statusOf("accepted", DAY), "accepted");
    assert.equal(await statusOf("canceled", DAY), "canceled");
    assert.equal(await statusOf("rejected", -DAY), "rejected");

    await assert.rejects(getInvitation(outsider, randomUUID()), hasCode("NOT_FOUND"));
  });

  test("only the recipient of a pending invitation sees its inviter's address, once verified", async () => {
    const recipient = { email: "recipient@example.com", id: other.userId };
    const pending = await invite({
      email: recipient.email,
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });
    const accepted = await invite({
      email: recipient.email,
      expiresInMs: DAY,
      role: "member",
      status: "accepted",
    });
    const address = `${owner.userId}@example.com`;

    await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.userId));
    assert.equal(await inviterEmailOf(recipient, pending), address);
    // Someone else holding the link, signed in to any account, doesn't.
    const stranger = { email: `${randomUUID()}@example.com`, id: randomUUID() };
    assert.equal(await inviterEmailOf(stranger, pending), null);
    // Nor does the recipient once the invitation was answered.
    assert.equal(await inviterEmailOf(recipient, accepted), null);

    // An unverified address could be anyone's: nobody sees it.
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, owner.userId));
    assert.equal(await inviterEmailOf(recipient, pending), null);
  });

  test("names stored with nothing visible show the workspace's slug or the person's address", async () => {
    const workspaceId = randomUUID();
    extraOrganizations.push(workspaceId);
    const slug = `blank-${workspaceId}`;
    await db.insert(organization).values({
      createdAt: new Date(),
      id: workspaceId,
      name: "\u200D\uFE0F",
      slug,
    });
    const inviterId = randomUUID();
    extraUsers.push(inviterId);
    await db.insert(user).values({
      email: `blank.${inviterId}@example.com`,
      emailVerified: true,
      id: inviterId,
      name: "\u{E0041}\u3164",
    });
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: workspaceId,
      role: "owner",
      userId: inviterId,
    });
    const asInviter = createWorkspaceContext({
      actor: { id: inviterId, name: "Blank", type: "user" },
      organizationId: workspaceId,
      role: "owner",
      userId: inviterId,
    });
    const { workspaces } = await listWorkspaces(asInviter);
    assert.deepEqual(
      workspaces.map((row) => row.name),
      [slug],
    );
    const { members } = await listMembers(asInviter);
    assert.deepEqual(
      members.map((row) => row.name),
      [`blank.${inviterId}`],
    );
    const invitationId = randomUUID();
    await db.insert(invitation).values({
      createdAt: new Date(),
      email: "newcomer@example.com",
      expiresAt: new Date(Date.now() + DAY),
      id: invitationId,
      inviterId,
      organizationId: workspaceId,
      role: "member",
      status: "pending",
    });
    const forRecipient = await getInvitation(
      { email: "newcomer@example.com", id: other.userId },
      invitationId,
    );
    assert.equal(forRecipient.workspaceName, slug);
    assert.equal(forRecipient.inviterName, `blank.${inviterId}`);
    // Someone the inviter's address isn't shown to doesn't learn part of it from the name.
    const forStranger = await getInvitation(
      { email: `${randomUUID()}@example.com`, id: randomUUID() },
      invitationId,
    );
    assert.equal(forStranger.inviterName, "Unnamed");
  });

  test("names stored before they were kept to one line are shown on one line", async () => {
    // A workspace and an inviter as an older version stored them, without normalizing.
    const workspaceId = randomUUID();
    extraOrganizations.push(workspaceId);
    await db.insert(organization).values({
      createdAt: new Date(),
      id: workspaceId,
      name: "Acme\u202E\nCorp",
      slug: `legacy-${workspaceId}`,
    });
    const inviterId = randomUUID();
    extraUsers.push(inviterId);
    await db.insert(user).values({
      email: `${inviterId}@example.com`,
      emailVerified: true,
      id: inviterId,
      name: "Ada\u200BL",
    });
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: workspaceId,
      role: "owner",
      userId: inviterId,
    });
    const invitationId = randomUUID();
    await db.insert(invitation).values({
      createdAt: new Date(),
      email: "newcomer@example.com",
      expiresAt: new Date(Date.now() + DAY),
      id: invitationId,
      inviterId,
      organizationId: workspaceId,
      role: "member",
      status: "pending",
    });
    const shown = await getInvitation(
      { email: "newcomer@example.com", id: other.userId },
      invitationId,
    );
    assert.equal(shown.workspaceName, "Acme Corp");
    assert.equal(shown.inviterName, "Ada L");
    assert.equal(shown.inviterEmail, `${inviterId}@example.com`);

    const asInviter = createWorkspaceContext({
      actor: { id: inviterId, name: "Ada", type: "user" },
      organizationId: workspaceId,
      role: "owner",
      userId: inviterId,
    });
    const { members } = await listMembers(asInviter);
    assert.deepEqual(
      members.map((row) => row.name),
      ["Ada L"],
    );
    const { workspaces } = await listWorkspaces(asInviter);
    assert.deepEqual(
      workspaces.map((row) => row.name),
      ["Acme Corp"],
    );
    const { invitations } = await listPendingInvitations(asInviter);
    assert.deepEqual(
      invitations.map((row) => row.inviterName),
      ["Ada L"],
    );
  });

  test("the invitation procedure needs only a session, not this workspace", async () => {
    const id = await invite({
      email: `${other.userId}@example.com`,
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });
    const now = new Date();
    const session: Session = {
      session: {
        createdAt: now,
        expiresAt: new Date(now.getTime() + 60_000),
        id: randomUUID(),
        ipAddress: null,
        token: randomUUID(),
        updatedAt: now,
        userAgent: null,
        userId: other.userId,
      },
      user: {
        createdAt: now,
        email: `${other.userId}@example.com`,
        emailVerified: true,
        id: other.userId,
        image: null,
        name: "Ozzie Outsider",
        updatedAt: now,
      },
    };
    const client = createRouterClient(appRouter, {
      context: {
        apiKey: null,
        db,
        // A header naming another workspace doesn't matter here.
        headers: new Headers({ "x-dataembed-workspace": randomUUID() }),
        session,
      },
    });
    const details = await client.workspace.invitation({ id });
    assert.deepEqual([details.forYou, details.workspaceName], [true, "Olive Owner's workspace"]);
    const anonymous = createRouterClient(appRouter, {
      context: { apiKey: null, db, headers: new Headers(), session: null },
    });
    await assert.rejects(anonymous.workspace.invitation({ id }), hasCode("UNAUTHORIZED"));
  });
});
