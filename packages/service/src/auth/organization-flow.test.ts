// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { and, eq, inArray, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";

import { z } from "zod";

import { generateApiKey } from "../api-keys/api-key-auth";
import { listMembers } from "../crm/team";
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

const isMemberOf = async (organizationId: string, userId: string) => {
  const row = await db.query.member.findFirst({ where: { organizationId, userId } });
  return row !== undefined;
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
  const invited = await auth.api.createInvitation({
    body: { email: invitee.email, organizationId, role },
    headers: inviter.headers,
  });
  await auth.api.acceptInvitation({
    body: { invitationId: invited.id },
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
      creatorMemberId: await memberIdOf(organizationId, createdBy),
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

/** A GET through better-auth's own HTTP handler, as a browser would send it. */
const read = async (path: string, person: Person, extra: Record<string, string> = {}) => {
  const headers = new Headers(person.headers);
  for (const [name, value] of Object.entries(extra)) {
    headers.set(name, value);
  }
  const response = await auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, { headers }),
  );
  return { status: response.status, text: await response.text() };
};

/** The workspace a person's session acts in, as stored now. */
const activeWorkspaceOf = async (person: Person) => {
  const session = await auth.api.getSession({
    headers: person.headers,
    query: { disableCookieCache: true },
  });
  return session?.session && "activeOrganizationId" in session.session
    ? session.session.activeOrganizationId
    : null;
};

const errorBodySchema = z.object({ body: z.object({ code: z.string() }) });

/** An error our hooks threw with this code (better-auth puts it in the error's body). */
const withCode = (code: string) => (error: Error) =>
  errorBodySchema.safeParse(error).data?.body.code === code;

/** The refusal a member gets from an invitation listing: the full workspace has more in it. */
const memberRefusal = (path: string) =>
  path.includes("get-full-organization")
    ? /Only workspace admins can read the full workspace \(it lists pending invitations\)\. Use workspace\.get and workspace\.members instead\./u
    : /Only workspace admins can see pending invitations\./u;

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

  test("only owners and admins see a workspace's invitations, whichever endpoint is asked", async () => {
    const pending = await auth.api.createInvitation({
      body: {
        email: `newhire-${randomUUID()}@example.com`,
        organizationId: owner.organizationId,
        role: "admin",
      },
      headers: owner.headers,
    });
    const workspace = await db.query.organization.findFirst({
      where: { id: owner.organizationId },
    });
    const slug = workspace?.slug;
    assert.ok(slug);
    const reads = [
      `/organization/list-invitations?organizationId=${owner.organizationId}`,
      `/organization/get-full-organization?organizationId=${owner.organizationId}`,
      `/organization/get-full-organization?organizationSlug=${slug}`,
      // Their own workspace's id, but the slug (which the endpoint prefers) of this one.
      `/organization/get-full-organization?organizationId=${plain.organizationId}&organizationSlug=${slug}`,
      // No organization named: the session's active one (this workspace, since they accepted).
      "/organization/list-invitations",
      "/organization/get-full-organization",
    ];
    for (const path of reads) {
      const refused = await read(path, plain);
      assert.equal(refused.status, 403, `${path} for a member`);
      assert.match(refused.text, memberRefusal(path));
      assert.ok(!refused.text.includes(pending.id));
    }
    for (const person of [admin, owner]) {
      for (const path of reads.slice(0, 3)) {
        const allowed = await read(path, person);
        assert.equal(allowed.status, 200, `${path} for an admin or owner`);
        assert.ok(allowed.text.includes(pending.id), `${path} lists the invitation`);
      }
    }
    // list-invitations ignores a slug and reads `organizationId`, else the active workspace: a
    // slug (unknown, or of a workspace they own) doesn't get them this workspace's list.
    const ownWorkspace = await db.query.organization.findFirst({
      where: { id: plain.organizationId },
    });
    const ownSlug = ownWorkspace?.slug;
    assert.ok(ownSlug);
    const sidesteps = [
      `/organization/list-invitations?organizationSlug=nope-${randomUUID()}`,
      `/organization/list-invitations?organizationSlug=${ownSlug}`,
      // A repeated parameter arrives as an array, which names no workspace we can tell.
      `/organization/list-invitations?organizationId=${plain.organizationId}&organizationId=${owner.organizationId}`,
      `/organization/get-full-organization?organizationSlug=nope-${randomUUID()}`,
      `/organization/get-full-organization?organizationSlug=${ownSlug}&organizationSlug=${slug}`,
    ];
    for (const path of sidesteps) {
      const refused = await read(path, plain);
      assert.equal(refused.status, 403, `${path} for a member`);
      assert.match(refused.text, memberRefusal(path));
      assert.ok(!refused.text.includes(pending.id));
    }
    // Their own workspace (they own it) by id lists its invitations, whatever is active.
    const own = await read(
      `/organization/list-invitations?organizationId=${plain.organizationId}`,
      plain,
    );
    assert.equal(own.status, 200);
    assert.ok(!own.text.includes(pending.id));
    await assert.rejects(
      auth.api.listInvitations({ headers: plain.headers, query: {} }),
      refusedWith("FORBIDDEN", /Only workspace admins/u),
    );
    const listed = await auth.api.listInvitations({
      headers: plain.headers,
      query: { organizationId: plain.organizationId },
    });
    assert.ok(Array.isArray(listed));

    const outsider = await signUp("Oscar Outsider");
    for (const path of reads.slice(0, 2)) {
      const refused = await read(path, outsider);
      assert.equal(refused.status, 403, `${path} for an outsider`);
      assert.doesNotMatch(refused.text, /Only workspace admins/u, "refused as an outsider");
      assert.ok(!refused.text.includes(pending.id));
    }
    await auth.api.cancelInvitation({
      body: { invitationId: pending.id },
      headers: owner.headers,
    });
  });

  test("reading a workspace one isn't in is refused, and leaves one's own active", async () => {
    const outsider = await signUp("Nina Nosy");
    const workspace = await db.query.organization.findFirst({
      where: { id: owner.organizationId },
    });
    assert.ok(workspace);
    for (const path of [
      `/organization/get-full-organization?organizationSlug=${workspace.slug}`,
      `/organization/get-full-organization?organizationId=${owner.organizationId}`,
      `/organization/get-organization?organizationId=${owner.organizationId}`,
      `/organization/get-organization?organizationSlug=${workspace.slug}`,
    ]) {
      const refused = await read(path, outsider);
      assert.equal(refused.status, 403, path);
      assert.match(refused.text, /You're not a member of this workspace\./u, path);
      assert.equal(await activeWorkspaceOf(outsider), outsider.organizationId, path);
    }
    // A workspace that doesn't exist: better-auth's own answer, nothing cleared either.
    const unknown = await read(
      `/organization/get-organization?organizationSlug=nope-${randomUUID()}`,
      outsider,
    );
    assert.notEqual(unknown.status, 200);
    assert.equal(await activeWorkspaceOf(outsider), outsider.organizationId);
    // Their own workspace reads as before.
    const own = await read(
      `/organization/get-organization?organizationId=${outsider.organizationId}`,
      outsider,
    );
    assert.equal(own.status, 200);
    assert.ok(own.text.includes(outsider.organizationId));
  });

  test("no GET under /organization/ is answered to another site", async () => {
    const path = `/organization/get-organization?organizationId=${owner.organizationId}`;
    const crossSite = await read(path, owner, { "sec-fetch-site": "cross-site" });
    assert.equal(crossSite.status, 403);
    assert.match(crossSite.text, /another site/u);
    const listed = await read("/organization/list", owner, { "sec-fetch-site": "cross-site" });
    assert.equal(listed.status, 403);
    // The app's own pages (same origin), and requests without the header, are answered.
    const sameOrigin = await read(path, owner, { "sec-fetch-site": "same-origin" });
    assert.equal(sameOrigin.status, 200);
    const unmarked = await read(path, owner);
    assert.equal(unmarked.status, 200);
    assert.equal(await activeWorkspaceOf(owner), owner.organizationId);
  });

  test("only an owner removes an owner", async () => {
    const boss = await signUp("Bea Boss");
    const deputy = await signUp("Dee Deputy");
    const helper = await signUp("Hal Helper");
    const second = await signUp("Sam Second");
    await inviteAndAccept(boss, deputy, boss.organizationId, "admin");
    await inviteAndAccept(boss, helper, boss.organizationId, "member");
    await inviteAndAccept(boss, second, boss.organizationId, "admin");
    const bossMember = await memberIdOf(boss.organizationId, boss.userId);
    const attempts = [
      { by: deputy, memberIdOrEmail: bossMember },
      { by: helper, memberIdOrEmail: bossMember },
      // By address, in the active workspace (theirs since they accepted).
      { by: deputy, memberIdOrEmail: boss.email.toUpperCase(), organizationId: undefined },
    ];
    for (const { by, memberIdOrEmail, ...rest } of attempts) {
      await assert.rejects(
        auth.api.removeMember({
          body: { memberIdOrEmail, organizationId: boss.organizationId, ...rest },
          headers: by.headers,
        }),
        (error: Error) =>
          refusedWith("FORBIDDEN", /^Only owners can remove an owner\.$/u)(error) &&
          withCode("ONLY_OWNERS_CAN_REMOVE_AN_OWNER")(error),
      );
    }
    assert.equal(await isMemberOf(boss.organizationId, boss.userId), true);
    // Over HTTP, the code reaches the client.
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/organization/remove-member", {
        body: JSON.stringify({ memberIdOrEmail: bossMember, organizationId: boss.organizationId }),
        headers: (() => {
          const headers = new Headers(deputy.headers);
          headers.set("content-type", "application/json");
          headers.set("origin", "http://localhost:3000");
          return headers;
        })(),
        method: "POST",
      }),
    );
    assert.equal(response.status, 403);
    assert.match(await response.text(), /"code":"ONLY_OWNERS_CAN_REMOVE_AN_OWNER"/u);
    // With two owners, an owner removes the other.
    const secondMember = await memberIdOf(boss.organizationId, second.userId);
    await auth.api.updateMemberRole({
      body: { memberId: secondMember, organizationId: boss.organizationId, role: "owner" },
      headers: boss.headers,
    });
    await auth.api.removeMember({
      body: { memberIdOrEmail: secondMember, organizationId: boss.organizationId },
      headers: boss.headers,
    });
    assert.equal(await isMemberOf(boss.organizationId, second.userId), false);
    // An admin still removes a member.
    await auth.api.removeMember({
      body: {
        memberIdOrEmail: await memberIdOf(boss.organizationId, helper.userId),
        organizationId: boss.organizationId,
      },
      headers: deputy.headers,
    });
    assert.equal(await isMemberOf(boss.organizationId, helper.userId), false);
  });

  test("a person is a member once, however many invitations they had", async () => {
    const joiner = await signUp("Jo Joiner");
    const body = {
      email: joiner.email,
      organizationId: owner.organizationId,
      role: "member" as const,
    };
    // Concurrent invitations to one address: better-auth's "already invited" check isn't atomic.
    const invited = await Promise.allSettled(
      Array.from({ length: 4 }, () => auth.api.createInvitation({ body, headers: owner.headers })),
    );
    const ids = invited.flatMap((outcome) =>
      outcome.status === "fulfilled" ? [outcome.value.id] : [],
    );
    assert.ok(ids.length >= 1);
    // However the race went, give them three pending invitations.
    while (ids.length < 3) {
      const id = randomUUID();
      await db.insert(invitation).values({
        email: joiner.email,
        expiresAt: new Date(Date.now() + 86_400_000),
        id,
        inviterId: owner.userId,
        organizationId: owner.organizationId,
        role: "member",
        status: "pending",
      });
      ids.push(id);
    }
    const [first = "", second = "", third = ""] = ids;
    await auth.api.acceptInvitation({ body: { invitationId: first }, headers: joiner.headers });
    const statuses = await db
      .select({ id: invitation.id, status: invitation.status })
      .from(invitation)
      .where(inArray(invitation.id, ids));
    for (const row of statuses) {
      assert.equal(row.status, row.id === first ? "accepted" : "canceled", row.id);
    }
    await assert.rejects(
      auth.api.acceptInvitation({ body: { invitationId: second }, headers: joiner.headers }),
      refusedWith("BAD_REQUEST"),
    );
    // Even one still pending (as a lost race could leave it) can't add them twice.
    await db.update(invitation).set({ status: "pending" }).where(eq(invitation.id, third));
    await assert.rejects(
      auth.api.acceptInvitation({ body: { invitationId: third }, headers: joiner.headers }),
      refusedWith("BAD_REQUEST", /already a member/u),
    );
    await assert.rejects(
      db.insert(member).values({
        createdAt: new Date(),
        id: randomUUID(),
        organizationId: owner.organizationId,
        role: "member",
        userId: joiner.userId,
      }),
      (error: Error) =>
        error.cause instanceof Error && /member_org_user_uidx/u.test(error.cause.message),
    );

    const ownerSession = await auth.api.getSession({ headers: owner.headers });
    assert.ok(ownerSession);
    const team = await listMembers(
      await resolveWorkspace({ apiKey: null, session: ownerSession }, "session"),
    );
    assert.equal(team.members.filter((row) => row.userId === joiner.userId).length, 1);

    await auth.api.removeMember({
      body: {
        memberIdOrEmail: await memberIdOf(owner.organizationId, joiner.userId),
        organizationId: owner.organizationId,
      },
      headers: owner.headers,
    });
    const joinerSession = await auth.api.getSession({
      headers: joiner.headers,
      query: { disableCookieCache: true },
    });
    assert.ok(joinerSession);
    await assert.rejects(
      resolveWorkspace(
        {
          apiKey: null,
          expectedOrganizationId: owner.organizationId,
          session: joinerSession,
        },
        "session",
      ),
      (error: Error) => "code" in error && error.code === "CONFLICT",
    );
    // The invitation the lost race left pending went with their membership: they rejoin only
    // through a new one.
    await assert.rejects(
      auth.api.acceptInvitation({ body: { invitationId: third }, headers: joiner.headers }),
      refusedWith("BAD_REQUEST", /Invitation not found/u),
    );
    assert.equal(await isMemberOf(owner.organizationId, joiner.userId), false);
  });

  test("leaving a workspace cancels its pending invitations to the leaver", async () => {
    const leaver = await signUp("Lee Leaver");
    await inviteAndAccept(owner, leaver, owner.organizationId, "member");
    // One left pending, as a lost accept race could leave it.
    const leftover = randomUUID();
    await db.insert(invitation).values({
      email: leaver.email.toUpperCase(),
      expiresAt: new Date(Date.now() + 86_400_000),
      id: leftover,
      inviterId: owner.userId,
      organizationId: owner.organizationId,
      role: "member",
      status: "pending",
    });
    await auth.api.leaveOrganization({
      body: { organizationId: owner.organizationId },
      headers: leaver.headers,
    });
    await assert.rejects(
      auth.api.acceptInvitation({ body: { invitationId: leftover }, headers: leaver.headers }),
      refusedWith("BAD_REQUEST", /Invitation not found/u),
    );
    assert.equal(await isMemberOf(owner.organizationId, leaver.userId), false);
  });

  test("a new invitation replaces an expired one to the same address", async () => {
    const email = `late-${randomUUID()}@example.com`;
    const body = { email, organizationId: owner.organizationId, role: "member" as const };
    const expired = await auth.api.createInvitation({ body, headers: owner.headers });
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(invitation.id, expired.id));
    // A resend of an expired invitation makes a new one too.
    const fresh = await auth.api.createInvitation({
      body: { ...body, email: email.toUpperCase(), resend: true },
      headers: owner.headers,
    });
    const pending = await db
      .select({ id: invitation.id })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, owner.organizationId),
          eq(invitation.email, email),
          eq(invitation.status, "pending"),
        ),
      );
    assert.deepEqual(pending, [{ id: fresh.id }]);
  });

  test("workspace names are one line of at most 60 characters", async () => {
    const created = await auth.api.createOrganization({
      body: {
        keepCurrentActiveOrganization: true,
        name: "Side\tproject",
        slug: `side-${randomUUID()}`,
      },
      headers: owner.headers,
    });
    assert.equal(created?.name, "Side project");
    const updated = await auth.api.updateOrganization({
      body: {
        data: { name: "Acme\n\nACTION REQUIRED:\u2028 visit\r\nnow\u200B" },
        organizationId: created?.id,
      },
      headers: owner.headers,
    });
    assert.equal(updated?.name, "Acme ACTION REQUIRED: visit now");
    // Nothing visible: joiners, a variation selector, tag characters, a musical beam mark.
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
        auth.api.updateOrganization({
          body: { data: { name }, organizationId: created?.id },
          headers: owner.headers,
        }),
        refusedWith("BAD_REQUEST", /1 to 60 characters/u),
      );
      await assert.rejects(
        auth.api.createOrganization({
          body: { keepCurrentActiveOrganization: true, name, slug: `bad-${randomUUID()}` },
          headers: owner.headers,
        }),
        refusedWith("BAD_REQUEST", /1 to 60 characters/u),
      );
    }
    // A name with something visible keeps its joiner.
    const joined = await auth.api.updateOrganization({
      body: { data: { name: "Acme\u200D" }, organizationId: created?.id },
      headers: owner.headers,
    });
    assert.equal(joined?.name, "Acme\u200D");
    await auth.api.updateOrganization({
      body: { data: { name: "Acme ACTION REQUIRED: visit now" }, organizationId: created?.id },
      headers: owner.headers,
    });
    // A slug-only update leaves the name alone.
    const reslugged = await auth.api.updateOrganization({
      body: { data: { slug: `side-${randomUUID()}` }, organizationId: created?.id },
      headers: owner.headers,
    });
    assert.equal(reslugged?.name, "Acme ACTION REQUIRED: visit now");
  });

  test("a very long or multi-line name still signs up, cut to fit", async () => {
    const longName = `Bartholomew\n${"Q".repeat(200)}`;
    const person = await signUp(longName);
    const stored = await db.query.user.findFirst({ where: { id: person.userId } });
    assert.ok(stored);
    assert.ok(stored.name.length <= 80, `${stored.name.length} characters`);
    assert.ok(stored.name.startsWith("Bartholomew QQQ") && stored.name.endsWith("…"));
    const workspace = await db.query.organization.findFirst({
      where: { id: person.organizationId },
    });
    assert.ok(workspace);
    assert.ok(workspace.name.length <= 60, workspace.name);
    assert.ok(workspace.name.endsWith("…'s workspace"), workspace.name);
    // Renaming oneself is cut the same way.
    await auth.api.updateUser({
      body: { name: `Bart\r\n${"Z".repeat(100)}` },
      headers: person.headers,
    });
    const renamed = await db.query.user.findFirst({ where: { id: person.userId } });
    assert.ok(renamed && renamed.name.length <= 80 && renamed.name.startsWith("Bart ZZZ"));
  });

  test("a person's name has something visible in it", async () => {
    // Signing up with a blank name takes the address's local part instead.
    const blank = await signUp("\u200D\uFE0F");
    const stored = await db.query.user.findFirst({ where: { id: blank.userId } });
    assert.equal(stored?.name, blank.email.slice(0, blank.email.indexOf("@")));
    const workspace = await db.query.organization.findFirst({
      where: { id: blank.organizationId },
    });
    assert.equal(workspace?.name, `${stored?.name}'s workspace`);
    // Renaming oneself to a blank name is refused; a name with a joiner in it isn't.
    await assert.rejects(
      auth.api.updateUser({ body: { name: "\u{E0041}\u200D" }, headers: blank.headers }),
      refusedWith("BAD_REQUEST", /at least one visible character/u),
    );
    await auth.api.updateUser({ body: { name: "Dev 👩\u200D💻" }, headers: blank.headers });
    const renamed = await db.query.user.findFirst({ where: { id: blank.userId } });
    assert.equal(renamed?.name, "Dev 👩\u200D💻");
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

  test("more requests than the pool has connections still get one new workspace, and others aren't starved", async () => {
    const loner = await signUp("Pat Pool");
    await auth.api.deleteOrganization({
      body: { organizationId: loner.organizationId },
      headers: loner.headers,
    });
    const session = await auth.api.getSession({
      headers: loner.headers,
      query: { disableCookieCache: true },
    });
    assert.ok(session);
    // 25 at once: more than the app pool's 10 connections.
    const burst = Promise.all(
      Array.from({ length: 25 }, () => resolveWorkspace({ apiKey: null, session }, "session")),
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
    const memberships = await db.select().from(member).where(eq(member.userId, loner.userId));
    assert.equal(memberships.length, 1);
    assert.ok(organizationIds.has(memberships[0]?.organizationId ?? ""));
  });
});
