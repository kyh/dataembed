// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";

import type { Session } from "../auth/auth";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { getInvitation, listMembers, listPendingInvitations, listWorkspaces } from "./team";

/**
 * The team page's reads: members with what the viewer may do to each (what the team procedures
 * allow), pending invitations for admins only, the caller's workspaces, and an invitation as its
 * link shows it to whoever opens it.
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

  const contextOf = (
    person: { userId: string; name?: string },
    role: MemberRole,
  ): WorkspaceContext =>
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
    const { workspaces } = await listWorkspaces(plain.userId, owner.organizationId);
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

    // Through the API: an owner or admin holding team:manage; members never.
    const keyOf = (creator: { userId: string }, creatorRole: MemberRole, scopes: Scope[]) =>
      routerClientFor({
        key: {
          creatorId: creator.userId,
          creatorRole,
          expiresAt: null,
          id: randomUUID(),
          name: "Script",
          organizationId: owner.organizationId,
          scopes,
        },
        kind: "api_key",
      });
    await assert.rejects(
      keyOf(plain, "member", ["team:manage"]).workspace.invitations({}),
      hasCode("FORBIDDEN"),
    );
    const reader = keyOf(owner, "owner", ["records:read", "schema:read"]);
    await assert.rejects(reader.workspace.invitations({}), hasCode("FORBIDDEN"));
    const viaKey = await keyOf(owner, "owner", ["team:manage"]).workspace.invitations({});
    assert.deepEqual(viaKey.invitations.map((row) => row.id).toSorted(), [live, stale].toSorted());
    // Members are what every member sees; the viewer is the key's creator.
    const team = await reader.workspace.members({});
    assert.equal(team.members.find((row) => row.isYou)?.userId, owner.userId);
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
    // A header naming another workspace doesn't matter here.
    const client = routerClientFor(
      { kind: "session", session },
      new Headers({ "x-dataembed-workspace": randomUUID() }),
    );
    const details = await client.workspace.invitation({ id });
    assert.deepEqual([details.forYou, details.workspaceName], [true, "Olive Owner's workspace"]);
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.workspace.invitation({ id }), hasCode("UNAUTHORIZED"));
  });
});
