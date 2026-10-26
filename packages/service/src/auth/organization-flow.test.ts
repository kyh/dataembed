// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { and, eq, inArray, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { generateApiKey } from "../api-keys/api-key-auth";
import { closeTestPools } from "../testing/workspace-fixture";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import { auth } from "./auth";

/**
 * The team flows through better-auth's own organization endpoints, with real sessions: what the
 * team page offers (see crm/team.ts) is what better-auth then allows, invitations only grant
 * admin or member, accepting one moves the session there, removal and leaving end the person's
 * API keys, and someone whose last workspace is deleted gets exactly one new one.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

interface Person {
  email: string;
  headers: Headers;
  /** Their personal workspace, made at sign-up. */
  organizationId: string;
  userId: string;
}

const createdUsers: string[] = [];

const signUp = async (name: string): Promise<Person> => {
  const email = `${randomUUID()}@example.com`;
  const response = await auth.api.signUpEmail({
    asResponse: true,
    body: { email, name, password: "password123" },
  });
  assert.equal(response.status, 200);
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .join("; ");
  const headers = new Headers({ cookie });
  const session = await auth.api.getSession({ headers });
  assert.ok(session);
  createdUsers.push(session.user.id);
  const membership = await db.query.member.findFirst({ where: { userId: session.user.id } });
  assert.ok(membership);
  return { email, headers, organizationId: membership.organizationId, userId: session.user.id };
};

const memberIdOf = async (organizationId: string, userId: string) => {
  const row = await db.query.member.findFirst({ where: { organizationId, userId } });
  assert.ok(row, "a membership");
  return row.id;
};

/** Invites `invitee` to `organizationId` as `role` (by `inviter`) and has them accept it. */
const inviteAndAccept = async (
  inviter: Person,
  invitee: Person,
  organizationId: string,
  role: "admin" | "member",
) => {
  const invitation = await auth.api.createInvitation({
    body: { email: invitee.email, organizationId, role },
    headers: inviter.headers,
  });
  await auth.api.acceptInvitation({
    body: { invitationId: invitation.id },
    headers: invitee.headers,
  });
};

/** Inserts a live API key `createdBy` made in `organizationId`; returns its id. */
const keyOf = async (organizationId: string, createdBy: string) => {
  const generated = generateApiKey();
  const [row] = await db
    .insert(apiKey)
    .values({
      createdBy,
      hash: generated.hash,
      name: "Script",
      organizationId,
      prefix: generated.prefix,
      scopes: ["records:read"],
    })
    .returning({ id: apiKey.id });
  assert.ok(row);
  return row.id;
};

const isRevoked = async (keyId: string) => {
  const row = await db.query.apiKey.findFirst({ where: { id: keyId } });
  return row?.revokedAt !== null && row?.revokedAt !== undefined;
};

/** An error better-auth's API threw, with this HTTP status name. */
const refusedWith = (status: string, message?: RegExp) => (error: Error) =>
  "status" in error &&
  error.status === status &&
  (message === undefined || message.test(error.message));

describe("organization flows", { skip }, () => {
  let owner: Person;
  let admin: Person;
  let plain: Person;

  before(async () => {
    owner = await signUp("Olive Owner");
    admin = await signUp("Ada Admin");
    plain = await signUp("Max Member");
    await inviteAndAccept(owner, admin, owner.organizationId, "admin");
    await inviteAndAccept(owner, plain, owner.organizationId, "member");
  });

  after(async () => {
    const memberships = await db
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(inArray(member.userId, createdUsers));
    const organizationIds = [
      ...new Set([owner.organizationId, ...memberships.map((row) => row.organizationId)]),
    ];
    await db.delete(organization).where(inArray(organization.id, organizationIds));
    await db.delete(user).where(inArray(user.id, createdUsers));
    await closeTestPools();
  });

  test("accepting an invitation makes that workspace the session's active one", async () => {
    const session = await auth.api.getSession({ headers: admin.headers });
    assert.ok(session);
    const workspace = await resolveWorkspace({ apiKey: null, session }, "session");
    assert.equal(workspace.organizationId, owner.organizationId);
    assert.equal(workspace.role, "admin");
  });

  test("an admin can't change an owner's role", async () => {
    await assert.rejects(
      auth.api.updateMemberRole({
        body: {
          memberId: await memberIdOf(owner.organizationId, owner.userId),
          organizationId: owner.organizationId,
          role: "member",
        },
        headers: admin.headers,
      }),
      refusedWith("FORBIDDEN"),
    );
  });

  test("the last owner can neither be demoted nor leave", async () => {
    await assert.rejects(
      auth.api.updateMemberRole({
        body: {
          memberId: await memberIdOf(owner.organizationId, owner.userId),
          organizationId: owner.organizationId,
          role: "admin",
        },
        headers: owner.headers,
      }),
      refusedWith("BAD_REQUEST"),
    );
    await assert.rejects(
      auth.api.leaveOrganization({
        body: { organizationId: owner.organizationId },
        headers: owner.headers,
      }),
      refusedWith("BAD_REQUEST"),
    );
    const role = await db.query.member.findFirst({
      where: { organizationId: owner.organizationId, userId: owner.userId },
    });
    assert.equal(role?.role, "owner");
  });

  test("nobody is invited as an owner", async () => {
    const outsider = `${randomUUID()}@example.com`;
    await assert.rejects(
      auth.api.createInvitation({
        body: { email: outsider, organizationId: owner.organizationId, role: "owner" },
        headers: owner.headers,
      }),
      refusedWith("BAD_REQUEST", /admin or a member/u),
    );
    await assert.rejects(
      auth.api.createInvitation({
        body: { email: outsider, organizationId: owner.organizationId, role: ["admin", "member"] },
        headers: owner.headers,
      }),
      refusedWith("BAD_REQUEST", /admin or a member/u),
    );
    const invited = await db.query.invitation.findMany({ where: { email: outsider } });
    assert.deepEqual(invited, []);
    // A valid invitation is valid for 7 days.
    const created = await auth.api.createInvitation({
      body: { email: outsider, organizationId: owner.organizationId, role: "member" },
      headers: owner.headers,
    });
    const days = (new Date(created.expiresAt).getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7, `expires in ${days} days`);
  });

  test("removing a member and leaving both revoke the person's API keys", async () => {
    const plainKey = await keyOf(owner.organizationId, plain.userId);
    const adminKey = await keyOf(owner.organizationId, admin.userId);
    await auth.api.removeMember({
      body: {
        memberIdOrEmail: await memberIdOf(owner.organizationId, plain.userId),
        organizationId: owner.organizationId,
      },
      headers: owner.headers,
    });
    assert.equal(await isRevoked(plainKey), true, "removal revokes");
    assert.equal(await isRevoked(adminKey), false);

    await auth.api.leaveOrganization({
      body: { organizationId: owner.organizationId },
      headers: admin.headers,
    });
    assert.equal(await isRevoked(adminKey), true, "leaving revokes");
  });

  test("deleting someone's only workspace gives them exactly one new one", async () => {
    const loner = await signUp("Lou Loner");
    await auth.api.deleteOrganization({
      body: { organizationId: loner.organizationId },
      headers: loner.headers,
    });
    const memberships = () => db.select().from(member).where(eq(member.userId, loner.userId));
    assert.deepEqual(await memberships(), []);
    const session = await auth.api.getSession({ headers: loner.headers });
    assert.ok(session);
    const [first, second] = await Promise.all([
      resolveWorkspace({ apiKey: null, session }, "session"),
      resolveWorkspace({ apiKey: null, session }, "session"),
    ]);
    assert.ok(first && second);
    assert.equal(first.organizationId, second.organizationId);
    assert.notEqual(first.organizationId, loner.organizationId);
    assert.equal(first.role, "owner");
    const now = await memberships();
    assert.equal(now.length, 1);
    const refreshed = await auth.api.getSession({
      headers: loner.headers,
      query: { disableCookieCache: true },
    });
    assert.equal(
      refreshed?.session && "activeOrganizationId" in refreshed.session
        ? refreshed.session.activeOrganizationId
        : null,
      first.organizationId,
      "the session acts in it",
    );
    const live = await db
      .select({ id: apiKey.id })
      .from(apiKey)
      .where(and(eq(apiKey.createdBy, loner.userId), isNull(apiKey.revokedAt)));
    assert.deepEqual(live, []);
  });
});
